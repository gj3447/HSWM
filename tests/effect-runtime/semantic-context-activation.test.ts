import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer, makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-runtime.js"
import { canonicalAtomV2SchemaContentBytes, decodeCanonicalAtomV2SchemaContent } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-content-bound.js"
import { type HSWMCanonicalSchemaV2 } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-schema.js"
import { NodePosixServicesLive } from "../../src/hswm/effect-runtime/src/effect-posix-services.js"
import { type BoundedSubprocess } from "../../src/hswm/effect-runtime/src/effect-bounded-subprocess.js"
import { type PosixFileSystem } from "../../src/hswm/effect-runtime/src/effect-posix-filesystem.js"
import { contextHash, type ContextPlan } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"
import { executeSelectedSemanticContext, prepareSemanticContext, semanticContextRequestMedia } from "../../src/hswm/effect-runtime/src/semantic-context-runtime.js"
import { predictionResponseFormat } from "../../src/hswm/effect-runtime/src/adaptive-output-domain.js"
import { chooseActivation, initializeActivation, decodeActivationPolicy, updateActivation } from "../../src/hswm/effect-runtime/src/semantic-context-activation-domain.js"
import { prepareActivationInitialization, prepareActivationLearning, selectContextActivation, assembleContextActivation, executeContextActivation, readActivationPolicy } from "../../src/hswm/effect-runtime/src/semantic-context-activation-runtime.js"
import { contextActivationProcess } from "../../src/hswm/effect-runtime/src/semantic-context-activation-process.js"
import { schema, spec, key, seedContext, unwrap } from "./semantic-context-fixture.js"
import { executeActivationLoop } from "../../src/hswm/effect-runtime/src/semantic-context-loop-runtime.js"
import { projectDormantActivationFeatures, projectDormantActivationPolicy } from "../../_research/cross_layer_map_v1/dormant-activation-map.mjs"
import { assembleSchurActivation, checkSchurActivation, projectSchurActivationPolicy, selectSchurActivation } from "../../_research/cross_layer_map_v1/schur-activation-map.mjs"
import { expandPooledContext, type PooledSemanticContext } from "../../src/hswm/effect-runtime/src/semantic-context-pool-domain.js"
import { compareSchurNodeCost, observeNodeSyntax, readSchurNodeCorpus, schurBenchmarkConfig,
  schurBenchmarkFeatures } from "../../_research/cross_layer_map_v1/schur-native-cost.mjs"

const policySchema: HSWMCanonicalSchemaV2 = { ...schema, kinds: [...schema.kinds, {
  kind: "semantic_context_policy", form: "RELATION", revisionPolicy: "LINEAR", allowedOwners: ["owner:context-test"], minimumArity: 1,
  referenceContracts: [
    { referenceType: "hswm:context-policy:scope", roles: [{ role: "candidate-root", targetKinds: ["semantic_relation"], minimum: 1, maximum: 72 }] },
    { referenceType: "hswm:reference:supersedes", roles: [{ role: "hswm:role:predecessor", targetKinds: ["semantic_context_policy"], minimum: 0, maximum: 1 }] }
  ]
}] }
const schemaBytes = unwrap(canonicalAtomV2SchemaContentBytes(policySchema))
const schemaHash = unwrap(decodeCanonicalAtomV2SchemaContent(schemaBytes)).binding.content.sha256
const grants = [{ authorizationRef: "fixture-auth", schemaVersion: schema.schemaVersion, schemaContentSha256: schemaHash, scopes: ["fixture"] }]
const layer = (root: string) => makeCanonicalAtomV2DurableRuntimeFileLayer(root, "activation-test-journal", schemaBytes, grants)
type Runtime = CanonicalAtomV2DurableRuntime["Type"]
const fixture = <A, E>(use: (runtime: Runtime, root: string) => Effect.Effect<A, E, BoundedSubprocess | PosixFileSystem>) => Effect.runPromise(Effect.acquireUseRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "context-activation-"))),
  root => seedContext.pipe(Effect.flatMap(runtime => use(runtime, root)), Effect.provide(layer(root))),
  root => Effect.sync(() => rmSync(root, { recursive: true, force: true }))
).pipe(Effect.provide(NodePosixServicesLive)))
const config = { encoderRevision: "test-signal/v1", featureNames: ["bias", "signal"], alpha: 1 }
const target = (revisionId: number) => ({ key: { ...key("policy:activation"), revisionId }, owner: "owner:context-test", authorizationRef: "fixture-auth", scope: "fixture", decidedAt: "2026-10-18T00:00:00.000Z" })
const features = (plan: ContextPlan, signal: number) => ({ encoderRevision: config.encoderRevision, eventSha256: contextHash(plan.spec.event), values: [1, signal] })
const decision = (plan: ContextPlan, revision: number, signal: number, mode = "EXPLORE") => ({ policyKey: target(revision).key, features: features(plan, signal), mode })
const cell = { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NOT_REAL_MODEL", max_tokens: 32 }
const scripted = { postJson: () => Effect.succeed(new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction: "observed", uncertainty: "scripted" }) } }] }))) }
const initialize = (runtime: Runtime) => Effect.gen(function* () {
  const plan = yield* prepareSemanticContext(runtime, spec)
  const proposal = yield* prepareActivationInitialization(runtime, plan, config, target(0))
  yield* runtime.submit(proposal.candidate)
  return yield* prepareSemanticContext(runtime, spec)
})

it("matches the ridge solution, learns only the selected arm, and rejects missing or malformed evidence", () => fixture(runtime => Effect.gen(function* () {
  const plan = yield* prepareSemanticContext(runtime, spec)
  const initial = yield* initializeActivation(plan, config)
  const learned = yield* updateActivation(initial, "door", features(plan, 1), 1, "a".repeat(64))
  expect(learned.arms[0]).toMatchObject({ a: [[2, 1], [1, 2]], b: [1, 1], observations: 1 })
  expect(learned.arms[1]).toEqual(initial.arms[1])
  const choice = yield* chooseActivation(plan, learned, features(plan, 1), "EXPLOIT")
  expect(choice.scores[0]?.mean).toBeCloseTo(2 / 3)
  expect(choice.scores[0]?.uncertaintyRadius).toBeCloseTo(Math.sqrt(2 / 3))
  for (const reward of [null, undefined, Number.NaN, -1, 2]) expect(Either.isLeft(updateActivation(initial, "door", features(plan, 1), reward, "b".repeat(64)))).toBe(true)
  for (const values of [[0, 0], [1], [1, Number.NaN], [1, 2]]) expect(Either.isLeft(chooseActivation(plan, learned, { ...features(plan, 1), values }, "EXPLOIT"))).toBe(true)
  expect(Either.isLeft(decodeActivationPolicy({ ...initial, arms: initial.arms.map(a => ({ ...a, observations: 3, a: [[1, 2], [2, 1]] })) }))).toBe(true)
  expect(Either.isLeft(chooseActivation(plan, learned, { ...features(plan, 1), encoderRevision: "changed" }, "EXPLOIT"))).toBe(true)
})))

it("executes, observes, admits numeric updates and changes activation across unseen inputs after reopening", () => fixture((runtime, root) => Effect.gen(function* () {
  yield* initialize(runtime)
  const sources = (yield* runtime.snapshot).canonical.atoms.filter(a => a.kind !== "semantic_context_policy")
  for (let revision = 0; revision < 12; revision++) {
    const signal = revision % 2 === 0 ? 1 : -1
    const plan = yield* prepareSemanticContext(runtime, { ...spec, event: `training ${revision}: signal=${signal}` })
    const executed = yield* executeContextActivation(runtime, plan, decision(plan, revision, signal), cell, scripted)
    if (!executed.trace) return yield* Effect.fail("missing trace")
    const expected = signal > 0 ? "door" : "calendar"
    const feedback = { traceContent: executed.trace.traceContent, reward: Number(executed.selection.candidateId === expected), observed: expected, source: "AUTHORED_FIXTURE_NOT_REAL_MODEL" }
    const proposal = yield* prepareActivationLearning(runtime, plan, feedback, target(revision + 1))
    expect((yield* selectContextActivation(runtime, plan, decision(plan, revision, signal))).policyKey.revisionId).toBe(revision)
    yield* runtime.submit(proposal.candidate)
    const fresh = yield* prepareSemanticContext(runtime, plan.spec)
    expect(Either.isLeft(yield* Effect.either(prepareActivationLearning(runtime, fresh, feedback, target(revision + 2))))).toBe(true)
  }
  expect((yield* runtime.snapshot).canonical.atoms.filter(a => a.kind !== "semantic_context_policy")).toEqual(sources)
  yield* Effect.gen(function* () {
    const reopened = yield* CanonicalAtomV2DurableRuntime
    for (const signal of [0.75, -0.75]) {
      const plan = yield* prepareSemanticContext(reopened, { ...spec, event: `unseen signal=${signal}` })
      const assembled = yield* assembleContextActivation(reopened, plan, decision(plan, 12, signal, "EXPLOIT"))
      expect(assembled.selection.candidateId).toBe(signal > 0 ? "door" : "calendar")
      expect(assembled.assembly?.payload.frames.map(f => f.relation.key.atomUid)).toEqual(signal > 0 ? ["relation:mandatory", "relation:door", "relation:companion"] : ["relation:mandatory", "relation:calendar"])
      expect(assembled.assembly?.payload.frames.every(f => f.roles.map(p => p.role).join(",") === "subject,context,evidence,exception")).toBe(true)
      const api = yield* contextActivationProcess({ contract: "hswm-context-activation-cli/v1", action: "select", durableRoot: root,
        journalLineageId: "activation-test-journal", schema: policySchema, spec: plan.spec, expectedPlanSha256: plan.planSha256, decision: decision(plan, 12, signal, "EXPLOIT") })
      expect(api).toEqual(assembled.selection)
    }
  }).pipe(Effect.provide(layer(root)))
})), 120000)

it("rejects changed preservation, wrong event features, unexecuted feedback and unauthorized writes", () => fixture(runtime => Effect.gen(function* () {
  const plan = yield* initialize(runtime)
  const wrong = { ...decision(plan, 0, 1), features: { ...features(plan, 1), eventSha256: "a".repeat(64) } }
  expect(Either.isLeft(yield* Effect.either(selectContextActivation(runtime, plan, wrong)))).toBe(true)
  const changed = yield* prepareSemanticContext(runtime, { ...spec, mandatoryRelationUids: [] })
  expect(Either.isLeft(yield* Effect.either(selectContextActivation(runtime, changed, decision(changed, 0, 1))))).toBe(true)
  const fakeTrace = yield* runtime.stageContent("application/vnd.hswm.semantic-context-trace-v1+json", new TextEncoder().encode("{}"))
  expect(Either.isLeft(yield* Effect.either(prepareActivationLearning(runtime, plan, { traceContent: fakeTrace, reward: 1, observed: "ok", source: "fake" }, target(1))))).toBe(true)
  const executed = yield* executeContextActivation(runtime, plan, decision(plan, 0, 1), cell, scripted)
  if (!executed.trace) return yield* Effect.fail("missing trace")
  const feedback = { traceContent: executed.trace.traceContent, reward: 1, observed: "ok", source: "test" }
  const proposal = yield* prepareActivationLearning(runtime, plan, feedback, { ...target(1), authorizationRef: "untrusted" })
  expect(Either.isLeft(yield* Effect.either(runtime.submit(proposal.candidate)))).toBe(true)
  expect((yield* selectContextActivation(runtime, plan, decision(plan, 0, 1))).policyKey.revisionId).toBe(0)
  const different = yield* prepareSemanticContext(runtime, { ...spec, event: "different event" })
  expect(Either.isLeft(yield* Effect.either(prepareActivationLearning(runtime, different, feedback, target(1))))).toBe(true)
})))

it("binds finite output choices and sentence indices through execution and feedback replay", () => fixture((runtime, root) => Effect.gen(function* () {
  const plan = yield* initialize(runtime)
  const selected = decision(plan, 0, 1)
  const predictionOptions = ["S", "U"]
  const plain = { ...cell, prediction_options: predictionOptions }
  const sampling = { temperature: 0, top_p: 1, seed: 77 }
  const formatted = { ...plain, uncertainty_format: "sentence_indices_v1", sampling } as const
  const response = (prediction: string, uncertainty: string) => new TextEncoder().encode(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ prediction, uncertainty }) } }]
  }))
  const structuredHttp = (prediction: string, uncertainty: string, format?: "sentence_indices_v1") => ({
    postJson: (request: { readonly body: Uint8Array }) => Effect.sync(() => {
      const body = JSON.parse(new TextDecoder().decode(request.body))
      expect(body.response_format).toEqual(predictionResponseFormat(predictionOptions, format))
      return response(prediction, uncertainty)
    })
  })
  const v4 = yield* executeContextActivation(runtime, plan, selected, plain, structuredHttp("S", "Supported."))
  expect(v4.trace?.requestContent.mediaType).toBe(semanticContextRequestMedia.choices)
  const v5 = yield* executeContextActivation(runtime, plan, selected, formatted,
    structuredHttp("S", "EVIDENCE: 1,2", "sentence_indices_v1"), "semantic_fields_v1")
  if (!v5.trace?.transport) return yield* Effect.fail("missing structured execution wire")
  expect(v5.trace.requestContent.mediaType).toBe(semanticContextRequestMedia.formatted)
  const feedback = { traceContent: v5.trace.traceContent, reward: 1, observed: "source supports claim", source: "SCRIPTED_REFERENCE" }
  const verified = yield* prepareActivationLearning(runtime, plan, feedback, target(1))
  expect(verified.policyKey).toEqual(target(1).key)
  yield* Effect.gen(function* () {
    const readonly = yield* CanonicalAtomV2DurableRuntime
    expect((yield* readonly.snapshot).canonical.revision).toBe(plan.stateRevision)
    expect(yield* readonly.readContent(feedback.traceContent)).toEqual(yield* runtime.readContent(feedback.traceContent))
    const content = yield* Effect.either(readonly.stageContent("text/plain", new TextEncoder().encode("blocked write")))
    expect(content).toMatchObject({ _tag: "Left", left: { detail: "Content store is read-only" } })
    expect(Either.isLeft(yield* Effect.either(readonly.submit(verified.candidate)))).toBe(true)
    expect((yield* readonly.snapshot).canonical.revision).toBe(plan.stateRevision)
  }).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer(root, "activation-test-journal", schemaBytes, grants)))

  const originalWire = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(v5.trace.transport.request)))
  expect(originalWire).toMatchObject(sampling)
  const changedWire = yield* runtime.stageContent(v5.trace.transport.request.mediaType, new TextEncoder().encode(JSON.stringify({
    ...originalWire, response_format: predictionResponseFormat(["R", "U"], "sentence_indices_v1")
  })))
  const saved = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(v5.trace.traceContent)))
  const changedTrace = yield* runtime.stageContent(v5.trace.traceContent.mediaType, new TextEncoder().encode(JSON.stringify({
    ...saved, transport: { ...saved.transport, request: changedWire }
  })))
  const forged = yield* Effect.either(prepareActivationLearning(runtime, plan, { ...feedback, traceContent: changedTrace }, target(1)))
  expect(forged).toMatchObject({ _tag: "Left", left: { detail: "Wire output differs from the bound prediction options or uncertainty format" } })

  const outside = yield* Effect.either(executeContextActivation(runtime, plan, selected, formatted,
    structuredHttp("R", "EVIDENCE: 1", "sentence_indices_v1")))
  expect(outside).toMatchObject({ _tag: "Left", left: { code: "PREDICTION_OUTSIDE_OPTIONS" } })
  const malformed = yield* Effect.either(executeContextActivation(runtime, plan, selected, formatted,
    structuredHttp("S", "EVIDENCE: 1\r", "sentence_indices_v1")))
  expect(malformed).toMatchObject({ _tag: "Left", left: { code: "PREDICTION_INVALID" } })
  const overlong = yield* Effect.either(executeContextActivation(runtime, plan, selected, plain, structuredHttp("S", "x".repeat(257))))
  expect(overlong).toMatchObject({ _tag: "Left", left: { code: "PREDICTION_INVALID" } })
  const unsupported = yield* Effect.either(executeContextActivation(runtime, plan, selected,
    { ...cell, uncertainty_format: "sentence_indices_v1" }, { postJson: () => Effect.die("invalid configuration cannot dispatch") }))
  expect(unsupported).toMatchObject({ _tag: "Left", left: { code: "CELL_INVALID" } })
  for (const invalidSampling of [{ ...sampling, seed: -1 }, { ...sampling, extra: true }]) {
    const rejected = yield* Effect.either(executeContextActivation(runtime, plan, selected,
      { ...formatted, sampling: invalidSampling }, { postJson: () => Effect.die("invalid sampling cannot dispatch") }))
    expect(rejected).toMatchObject({ _tag: "Left", left: { code: "CELL_INVALID" } })
  }
  expect((yield* selectContextActivation(runtime, plan, selected)).policyKey.revisionId).toBe(0)
})), 30000)

it("preserves observed Step and owner-admitted Learn across a zero-feature policy projection", () => fixture((runtime, root) => Effect.gen(function* () {
  const fullConfig = { encoderRevision: "syntax-full/v1", featureNames: ["signal", "dormant"], alpha: 1 }
  const compactConfig = { ...fullConfig, encoderRevision: "syntax-compact/v1", featureNames: ["signal"] }
  const policyTarget = (width: "full" | "compact", revision: number) => ({ ...target(revision),
    key: { ...key("policy:syntax:" + width), revisionId: revision } })
  const revisions = ["full", "compact"] as const
  const planFor = (rt: Runtime, source: string, id: string) => prepareSemanticContext(rt, {
    ...spec, event: JSON.stringify({ id, sourceSha256: contextHash(source) })
  })
  const fullFeatures = (plan: ContextPlan, signal: number) => ({ encoderRevision: fullConfig.encoderRevision,
    eventSha256: contextHash(plan.spec.event), values: [signal, 0] })
  const decisionFor = (plan: ContextPlan, width: typeof revisions[number], revision: number, signal: number, mode: string) => {
    const values = fullFeatures(plan, signal)
    return { policyKey: policyTarget(width, revision).key, mode, features: width === "full" ? values :
      unwrap(projectDormantActivationFeatures(values, fullConfig.encoderRevision, compactConfig.encoderRevision)) }
  }
  const observations = join(root, "node-observations")
  mkdirSync(observations, { mode: 0o700 })
  const prepareObservation = (id: string, source: string) => {
    const path = join(observations, id + ".mjs")
    writeFileSync(path, source, { flag: "wx", mode: 0o600 })
    return path
  }
  const measure = (path: string, source: string) => Effect.sync(() => {
    expect(readFileSync(path, "utf8")).toBe(source)
    const result = spawnSync(process.execPath, ["--check", path], { encoding: "utf8", timeout: 3000, env: {} })
    expect(result.error).toBeUndefined()
    expect(result.signal).toBeNull()
    expect([0, 1]).toContain(result.status)
    return { output: result.status === 0 ? "PASSED" : "FAILED", exit: result.status, sourceSha256: contextHash(source) }
  })
  const scriptedHttp = { postJson: () => Effect.succeed(new TextEncoder().encode(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ prediction: "PASSED", uncertainty: "test prediction" }) } }]
  }))) }

  for (const width of revisions) {
    const plan = yield* prepareSemanticContext(runtime, spec)
    const initialized = yield* prepareActivationInitialization(runtime, plan, width === "full" ? fullConfig : compactConfig,
      policyTarget(width, 0))
    yield* runtime.submit(initialized.candidate)
  }
  const pairChoices: Array<readonly [string, number]> = []
  const sources = ["export const first = 1;\n", "export const second = ;\n",
    "export const third = 3;\n", "export const fourth = ;\n"]
  const signals = [1, -1, 1, -1]
  for (const [revision, source] of sources.entries()) {
    const id = "learn-" + revision
    const path = prepareObservation(id, source)
    const paired = yield* Effect.forEach(revisions, width => Effect.gen(function* () {
      const plan = yield* planFor(runtime, source, id)
      const learned = yield* executeActivationLoop(runtime, plan, {
        decision: decisionFor(plan, width, revision, signals[revision]!, "EXPLORE"), cell,
        mode: "TRAIN", target: policyTarget(width, revision + 1)
      }, {
        http: scriptedHttp, admit: proposal => runtime.submit(proposal.candidate),
        evaluate: execution => measure(path, source).pipe(Effect.map(outcome => ({
          reward: Number(execution.trace?.prediction === outcome.output), observed: JSON.stringify(outcome),
          source: "local:node-syntax-exit/v1", continue: true
        })))
      })
      expect(learned.status).toBe("UPDATED")
      expect(learned.readback?.atom.key).toEqual(policyTarget(width, revision + 1).key)
      if (!learned.readback || !learned.proposal) return yield* Effect.fail("Expected a durable W successor")
      const policy = learned.readback.policy
      expect(policy.feedbackSha256).toBe(learned.proposal.outcomeContent.sha256)
      return { choice: learned.execution.selection.candidateId, scores: learned.execution.selection.scores,
        reward: learned.assessment.reward, observed: learned.assessment.observed, policy }
    }))
    const [full, compact] = paired
    expect(full && compact).toBeTruthy()
    const { policy: fullPolicy, ...fullObservation } = full!
    const { policy: compactPolicy, ...compactObservation } = compact!
    expect(fullObservation).toEqual(compactObservation)
    const projected = unwrap(projectDormantActivationPolicy(fullPolicy, compactConfig.encoderRevision))
    expect(projected.arms).toEqual(compactPolicy.arms)
    expect(projected.scopeSha256).toBe(compactPolicy.scopeSha256)
    expect(projected.feedbackSha256).toBe(fullPolicy.feedbackSha256)
    pairChoices.push([full!.choice, full!.reward!])
  }
  expect(new Set(pairChoices.map(([choice]) => choice)).size).toBe(2)
  expect(pairChoices.map(([, reward]) => reward)).toEqual([1, 0, 1, 0])

  yield* Effect.gen(function* () {
    const reopened = yield* CanonicalAtomV2DurableRuntime
    const probes = ["export function valid() { return 7; }\n", "export function bad() { return +; }\n"]
    for (const [index, source] of probes.entries()) {
      const id = "probe-" + index
      const plan = yield* planFor(reopened, source, id)
      const path = prepareObservation(id, source)
      const paired = yield* Effect.forEach(revisions, width => Effect.gen(function* () {
        const decision = decisionFor(plan, width, sources.length, index ? -0.5 : 0.5, "EXPLOIT")
        if (process.env["HSWM_RUN_LAYER_MAP_PROCESS"] === "1") {
          const script = resolve(import.meta.dirname, "../../src/hswm/effect-runtime/dist/semantic-context-activation-process.js")
          const child = spawnSync(process.execPath, [script], { input: JSON.stringify({
            contract: "hswm-context-activation-cli/v1", action: "assemble", durableRoot: root,
            journalLineageId: "activation-test-journal", schema: policySchema, spec: plan.spec,
            expectedPlanSha256: plan.planSha256, decision
          }), encoding: "utf8", timeout: 5000 })
          expect(child.status, child.stderr).toBe(0)
          expect(JSON.parse(child.stdout)).toEqual(yield* assembleContextActivation(reopened, plan, decision))
        }
        const policy = yield* readActivationPolicy(reopened, plan, decision.policyKey)
        const audited = yield* executeActivationLoop(reopened, plan, { decision, cell, mode: "AUDIT", target: policyTarget(width, 5) }, {
          http: scriptedHttp, admit: () => Effect.die("AUDIT cannot write a policy"),
          evaluate: () => measure(path, source).pipe(Effect.map(outcome => ({
            reward: null, observed: JSON.stringify(outcome), source: "local:node-syntax-exit/v1", continue: true
          })))
        })
        expect(audited.status).toBe("AUDITED")
        return { bytes: policy.atom.content.byteLength, choice: audited.execution.selection.candidateId,
          scores: audited.execution.selection.scores, prediction: audited.execution.trace?.prediction,
          observed: audited.assessment.observed }
      }))
      const [full, compact] = paired
      const { bytes: fullBytes, ...fullOutcome } = full!
      const { bytes: compactBytes, ...compactOutcome } = compact!
      expect(compactOutcome).toEqual(fullOutcome)
      expect(compactBytes).toBeLessThan(fullBytes)
      if (process.env["HSWM_RUN_LAYER_MAP_PROCESS"] === "1") {
        console.log(JSON.stringify({ evidence: "NATIVE_LAYER_MAP_AUDIT", id, fullBytes, compactBytes,
          choice: compactOutcome.choice, observed: JSON.parse(compactOutcome.observed) }))
      }
    }
  }).pipe(Effect.provide(layer(root)))
})), 60000)

it("refuses a projected event or policy when the omitted coordinate changes native choice", () => fixture(runtime => Effect.gen(function* () {
  const plan = yield* prepareSemanticContext(runtime, spec)
  const initial = yield* initializeActivation(plan, config)
  const dormant = { ...features(plan, 0), values: [0, 1] }
  const history = (doorReward: number, calendarReward: number) => Effect.gen(function* () {
    const first = yield* updateActivation(initial, "door", dormant, doorReward, "a".repeat(64))
    return yield* updateActivation(first, "calendar", dormant, calendarReward, "b".repeat(64))
  })
  const left = yield* history(1, 0)
  const right = yield* history(0, 1)
  expect(yield* projectDormantActivationPolicy(left, "compact/v1")).toEqual(
    yield* projectDormantActivationPolicy(right, "compact/v1"))
  expect((yield* chooseActivation(plan, left, dormant, "EXPLOIT")).candidateId).toBe("door")
  expect((yield* chooseActivation(plan, right, dormant, "EXPLOIT")).candidateId).toBe("calendar")
  expect(projectDormantActivationFeatures(dormant, config.encoderRevision, "compact/v1")).toMatchObject({ _tag: "Left" })
  const coupled = yield* updateActivation(initial, "door", features(plan, 1), 1, "a".repeat(64))
  const active = features(plan, 0)
  const withAlternative = yield* updateActivation(coupled, "calendar", active, 0.5, "c".repeat(64))
  const high = yield* updateActivation(withAlternative, "door", dormant, 0, "d".repeat(64))
  const low = yield* updateActivation(withAlternative, "door", dormant, 1, "d".repeat(64))
  expect((yield* chooseActivation(plan, high, active, "EXPLOIT")).candidateId).toBe("door")
  expect((yield* chooseActivation(plan, low, active, "EXPLOIT")).candidateId).toBe("calendar")
  for (const policy of [high, low]) expect(projectDormantActivationPolicy(policy, "compact/v1")).toMatchObject({ _tag: "Left" })
  expect(projectDormantActivationPolicy(initial, config.encoderRevision)).toMatchObject({ _tag: "Left" })
})))

it("uses a Schur map after observing correlated native statistics and checks each retained update", () => fixture((runtime, root) => Effect.gen(function* () {
  const fullConfig = { encoderRevision: "schur-full/v1", featureNames: ["signal", "context", "dormant"], alpha: 0.6 }
  const compactEncoder = "schur-retained/v1"
  const initial = yield* prepareSemanticContext(runtime, spec)
  yield* runtime.submit((yield* prepareActivationInitialization(runtime, initial, fullConfig, target(0))).candidate)
  const cases = [
    { values: [1, 0.5, 1], valid: true }, { values: [-1, 1, -1], valid: true }, { values: [1, 0, 1], valid: false },
    { values: [1, 0.5, 0], valid: true }, { values: [-1, 0.75, 0], valid: false },
    { values: [0.5, -1, 0], valid: true }, { values: [1, 0.25, 0], valid: false }
  ]
  const observedNode = (id: string, valid: boolean) => {
    const path = join(root, id + ".mjs")
    const statement = valid ? "export const valid = 1;\n" : "export const invalid = ;\n"
    const source = "// " + id + "\n" + statement
    writeFileSync(path, source, { flag: "wx", mode: 0o600 })
    return { source, evaluate: () => Effect.sync(() => {
      expect(readFileSync(path, "utf8")).toBe(source)
      const result = spawnSync(process.execPath, ["--check", path], { encoding: "utf8", timeout: 3000, env: {} })
      expect(result.error).toBeUndefined()
      expect(result.signal).toBeNull()
      expect(result.status).toBe(valid ? 0 : 1)
      return { exit: result.status!, sourceSha256: contextHash(source) }
    }) }
  }
  const predictionHttp = { postJson: () => Effect.succeed(new TextEncoder().encode(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ prediction: "PASSED", uncertainty: "test prediction" }) } }]
  }))) }
  const decisionAt = (plan: ContextPlan, revision: number, values: number[], mode: "EXPLOIT" | "EXPLORE") => ({
    policyKey: target(revision).key, mode, features: {
      encoderRevision: fullConfig.encoderRevision, values, eventSha256: contextHash(plan.spec.event)
    }
  })
  const compare = (a: readonly number[], b: readonly number[]) => {
    expect(a).toHaveLength(b.length)
    const error = Math.max(0, ...a.map((value, index) => Math.abs(value - b[index]!)))
    expect(error).toBeLessThan(1e-12)
    return error
  }
  const scoreValues = (scores: readonly { mean: number; score: number; uncertaintyRadius: number }[]) =>
    scores.flatMap(row => [row.mean, row.score, row.uncertaintyRadius])
  let largestError = 0
  for (const [revision, scenario] of cases.entries()) {
    const id = "schur-train-" + revision
    const node = observedNode(id, scenario.valid)
    const plan = yield* prepareSemanticContext(runtime, { ...spec, event: JSON.stringify({ id, sourceSha256: contextHash(node.source) }) })
    const { policy } = yield* readActivationPolicy(runtime, plan, target(revision).key)
    const decision = decisionAt(plan, revision, scenario.values, "EXPLORE")
    const retained = revision < 3 ? null : yield* checkSchurActivation(plan, policy, decision.features, decision.mode, compactEncoder)
    if (revision === 3) {
      expect(policy.arms.every(arm => arm.a[0]![2] !== 0)).toBe(true)
      expect(retained?.policy.arms[0]?.a[0]?.[0]).not.toBe(policy.arms[0]?.a[0]?.[0])
      expect(retained?.policy.arms[0]?.b[0]).not.toBe(policy.arms[0]?.b[0])
    }
    const learned = yield* executeActivationLoop(runtime, plan, { mode: "TRAIN", target: target(revision + 1), decision, cell }, {
      http: predictionHttp, admit: proposal => runtime.submit(proposal.candidate),
      evaluate: execution => node.evaluate().pipe(Effect.map(outcome => ({
        reward: Number(execution.trace?.prediction === (outcome.exit === 0 ? "PASSED" : "FAILED")),
        observed: JSON.stringify(outcome), source: "local:node-syntax-exit/v1", continue: true
      })))
    })
    expect(learned.status).toBe("UPDATED")
    if (!learned.readback || !learned.proposal) return yield* Effect.fail("Expected admitted full policy update")
    expect(learned.readback.atom.key).toEqual(target(revision + 1).key)
    expect(learned.readback.policy.feedbackSha256).toBe(learned.proposal.outcomeContent.sha256)
    if (retained) {
      const reference = learned.execution.selection
      expect(reference.candidateId).toBe(retained.selection.candidateId)
      largestError = Math.max(largestError, compare(scoreValues(reference.scores), scoreValues(retained.selection.scores)))
      const actual = yield* projectSchurActivationPolicy(learned.readback.policy, compactEncoder)
      const expected = yield* updateActivation(retained.policy, retained.selection.candidateId, retained.features,
        learned.assessment.reward, learned.proposal.outcomeContent.sha256)
      expect(actual.arms.map(arm => [arm.candidateId, arm.observations])).toEqual(expected.arms.map(arm => [arm.candidateId, arm.observations]))
      expect(actual.feedbackSha256).toBe(expected.feedbackSha256)
      expect(actual.scopeSha256).toBe(expected.scopeSha256)
      const statistics = (value: typeof actual) => value.arms.flatMap(arm => [...arm.a.flat(), ...arm.b])
      largestError = Math.max(largestError, compare(statistics(actual), statistics(expected)))
    }
  }
  const reopenedEvidence = yield* Effect.gen(function* () {
    const reopened = yield* CanonicalAtomV2DurableRuntime
    const outcomes = []
    for (const [index, values] of [[0.5, 1, 0], [-1, 0.5, 0]].entries()) {
      const id = "schur-held-" + index
      const node = observedNode(id, index === 0)
      const plan = yield* prepareSemanticContext(reopened, { ...spec, event: JSON.stringify({ id, sourceSha256: contextHash(node.source) }) })
      const decision = decisionAt(plan, cases.length, values, "EXPLOIT")
      const { policy, atom } = yield* readActivationPolicy(reopened, plan, decision.policyKey)
      expect(atom.key.revisionId).toBe(7)
      const retained = yield* checkSchurActivation(plan, policy, decision.features, decision.mode, compactEncoder)
      if (process.env["HSWM_RUN_LAYER_MAP_PROCESS"] === "1") {
        const cli = resolve(import.meta.dirname, "../../src/hswm/effect-runtime/dist/semantic-context-activation-process.js")
        const child = spawnSync(process.execPath, [cli], { input: JSON.stringify({
          contract: "hswm-context-activation-cli/v1", action: "assemble", durableRoot: root,
          journalLineageId: "activation-test-journal", schema: policySchema, spec: plan.spec,
          expectedPlanSha256: plan.planSha256, decision
        }), encoding: "utf8", timeout: 5000 })
        expect(child.status, child.stderr).toBe(0)
        expect(JSON.parse(child.stdout)).toEqual(yield* assembleContextActivation(reopened, plan, decision))
      }
      const audited = yield* executeActivationLoop(reopened, plan, { decision, cell, mode: "AUDIT", target: target(8) }, {
        http: predictionHttp, admit: () => Effect.die("AUDIT cannot write"),
        evaluate: () => node.evaluate().pipe(Effect.map(outcome => ({
          reward: null, observed: JSON.stringify(outcome), source: "local:node-syntax-exit/v1", continue: true
        })))
      })
      expect(audited.status).toBe("AUDITED")
      expect(audited.execution.selection.candidateId).toBe(retained.selection.candidateId)
      largestError = Math.max(largestError, compare(scoreValues(audited.execution.selection.scores), scoreValues(retained.selection.scores)))
      outcomes.push({ id, output: JSON.parse(audited.assessment.observed), selection: retained.selection.candidateId })
    }
    return outcomes
  }).pipe(Effect.provide(layer(root)))
  if (process.env["HSWM_RUN_LAYER_MAP_PROCESS"] === "1") {
    console.log(JSON.stringify({ evidence: "NATIVE_SCHUR_MAP_AUDIT", largestError, outcomes: reopenedEvidence }))
  }
})), 120000)

it("rejects a Schur projection that changes the native floating-point choice", () => fixture(runtime => Effect.gen(function* () {
  const plan = yield* prepareSemanticContext(runtime, spec)
  const initial = yield* initializeActivation(plan, config)
  const policy = { ...initial, arms: [
    { ...initial.arms[0]!, observations: 8, a: [[1.25, 0], [0, 1]], b: [0.25, 0] },
    { ...initial.arms[1]!, observations: 8, a: [[1.2578125, 0.125], [0.125, 2]], b: [0.375, 2] }
  ] }
  const event = features(plan, 0)
  const encoder = "tie-retained/v1"
  const projected = yield* projectSchurActivationPolicy(policy, encoder)
  expect(projected.arms.map(arm => [arm.a, arm.b])).toEqual([[[[1.25]], [0.25]], [[[1.25]], [0.25]]])
  expect((yield* chooseActivation(plan, policy, event, "EXPLOIT")).candidateId).toBe("calendar")
  const compact = yield* projectDormantActivationFeatures(event, config.encoderRevision, encoder)
  expect((yield* chooseActivation(plan, projected, compact, "EXPLOIT")).candidateId).toBe("door")
  expect(checkSchurActivation(plan, policy, event, "EXPLOIT", encoder)).toMatchObject({
    _tag: "Left", left: { detail: "Native floating-point selection changes under Schur projection" }
  })
  expect(checkSchurActivation(plan, policy, features(plan, 1), "EXPLOIT", encoder)).toMatchObject({ _tag: "Left" })
  const fallback = yield* selectSchurActivation(plan, policy, event, "EXPLOIT")
  expect(fallback).toMatchObject({ status: "FULL", reason: "NATIVE_CHOICE_CHANGED", retained: [0, 1],
    selection: { candidateId: "calendar" } })
  expect(projectSchurActivationPolicy(policy, encoder, [1, 1])).toMatchObject({ _tag: "Left" })

})))

it("reselects the retained coordinates after native learning and after a separate process opens the graph", () => fixture((runtime, root) => Effect.gen(function* () {
  const four = { encoderRevision: "dynamic-syntax/v1", featureNames: ["syntax", "relation", "context", "source"], alpha: 0.6 }
  const initial = yield* prepareSemanticContext(runtime, spec)
  yield* runtime.submit((yield* prepareActivationInitialization(runtime, initial, four, target(0))).candidate)
  const observations = [
    { values: [1, 0.5, 1, 0.5], valid: true }, { values: [-1, 1, -1, 0.5], valid: true },
    { values: [1, 0.25, 1, -0.5], valid: false }, { values: [1, 0.5, 0, 0], valid: true },
    { values: [0, 0.75, 1, 0], valid: false }, { values: [0.5, 0, 1, -0.25], valid: true },
    { values: [1, 0.5, 0, 0], valid: false }
  ]
  const eventFor = (id: string) => {
    const path = join(root, id + ".mjs")
    const source = readFileSync(path, "utf8")
    return { ...spec, event: JSON.stringify({ id, sourceSha256: contextHash(source) }) }
  }
  const createSource = (id: string, valid: boolean) => {
    const source = "// " + id + "\n" + (valid ? "export const value = 1;" : "export const value = ;")
    writeFileSync(join(root, id + ".mjs"), source, { flag: "wx", mode: 0o600 })
  }
  const observed = (id: string, plan: ContextPlan) => Effect.sync(() => {
    const path = join(root, id + ".mjs")
    expect(contextHash(readFileSync(path, "utf8"))).toBe(JSON.parse(plan.spec.event).sourceSha256)
    const result = spawnSync(process.execPath, ["--check", path], { timeout: 3000, env: {}, encoding: "utf8" })
    expect(result.error).toBeUndefined()
    expect(result.signal).toBeNull()
    expect([0, 1]).toContain(result.status)
    return { exit: result.status!, sourceSha256: JSON.parse(plan.spec.event).sourceSha256 as string }
  })
  const input = (plan: ContextPlan, revision: number, values: number[], mode: "EXPLORE" | "EXPLOIT") => ({
    policyKey: target(revision).key, mode, features: { encoderRevision: four.encoderRevision,
      eventSha256: contextHash(plan.spec.event), values }
  })
  const http = { postJson: () => Effect.succeed(new TextEncoder().encode(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ prediction: "PASSED", uncertainty: "local fixture" }) } }]
  }))) }
  const trainingViews = []
  for (const [revision, { values, valid }] of observations.entries()) {
    const id = "dynamic-train-" + revision
    createSource(id, valid)
    const plan = yield* prepareSemanticContext(runtime, eventFor(id))
    const decision = input(plan, revision, values, "EXPLORE")
    const mapped = yield* assembleSchurActivation(runtime, plan, decision)
    const native = yield* assembleContextActivation(runtime, plan, decision)
    expect(mapped.selection).toEqual(native.selection)
    expect(mapped.assembly).toEqual(native.assembly)
    expect(mapped.sourceKey.revisionId).toBe(revision)
    const trained = yield* executeActivationLoop(runtime, plan, { mode: "TRAIN", target: target(revision + 1), decision, cell }, {
      http, admit: proposal => runtime.submit(proposal.candidate),
      evaluate: result => observed(id, plan).pipe(Effect.map(outcome => ({
        reward: Number(result.trace?.prediction === (outcome.exit === 0 ? "PASSED" : "FAILED")),
        observed: JSON.stringify(outcome), source: "local:node-syntax-exit/v1", continue: true
      })))
    })
    expect(trained.status).toBe("UPDATED")
    expect(trained.execution.selection).toEqual(mapped.selection)
    expect(trained.readback?.atom.key.revisionId).toBe(revision + 1)
    expect((yield* Effect.either(assembleSchurActivation(runtime, plan, decision)))._tag).toBe("Left")
    trainingViews.push({ status: mapped.view.status, retained: mapped.view.retained,
      source: mapped.sourceContent.sha256, encoder: mapped.view.features.encoderRevision })
  }
  expect(trainingViews.map(row => row.status)).toEqual(["FULL", "FULL", "FULL", "MAPPED", "MAPPED", "MAPPED", "MAPPED"])
  expect(trainingViews.slice(3).map(row => row.retained)).toEqual([[0, 1], [1, 2], [0, 2, 3], [0, 1]])
  expect(trainingViews[3]?.encoder).toBe(trainingViews[6]?.encoder)
  expect(trainingViews[3]?.source).not.toBe(trainingViews[6]?.source)

  const audits = yield* Effect.gen(function* () {
    const reopened = yield* CanonicalAtomV2DurableRuntime
    const before = yield* reopened.snapshot
    const cases = [
      { values: [0, 0, -1, 0], retained: [2] }, { values: [0.75, -0.5, 0.25, 0.5], retained: [0, 1, 2, 3] },
      { values: [0, 1, 0, 0.5], retained: [1, 3] }
    ]
    const checked = yield* Effect.forEach(cases, ({ values, retained }, index) => Effect.gen(function* () {
      const id = "dynamic-audit-" + index
      createSource(id, index !== 1)
      const plan = yield* prepareSemanticContext(reopened, eventFor(id))
      const decision = input(plan, observations.length, values, "EXPLOIT")
      const result = yield* assembleSchurActivation(reopened, plan, decision)
      expect(result.view.retained).toEqual(retained)
      expect(result.view.status).toBe(retained.length < 4 ? "MAPPED" : "FULL")
      expect(result.sourceKey.revisionId).toBe(7)
      expect(result.selection).toEqual(yield* selectContextActivation(reopened, plan, decision))
      const child = process.env["HSWM_DYNAMIC_SCHUR_PROCESS"]
      if (child) {
        const out = spawnSync(process.execPath, [child], { input: JSON.stringify({
          durableRoot: root, journalLineageId: "activation-test-journal", schema: policySchema,
          spec: plan.spec, decision, expectedPlanSha256: plan.planSha256
        }), timeout: 5000, encoding: "utf8" })
        expect(out.status, out.stderr).toBe(0)
        expect(JSON.parse(out.stdout)).toEqual(result)
      }
      const execution = yield* executeSelectedSemanticContext(reopened, plan, result.selection, cell, http)
      expect(execution.trace?.canonicalWrite).toBe(false)
      return { id, status: result.view.status, retained, policyRevision: result.sourceKey.revisionId,
        selection: result.selection.candidateId, observed: yield* observed(id, plan) }
    }))
    const plan = yield* prepareSemanticContext(reopened, eventFor("dynamic-audit-0"))
    const policy = (yield* readActivationPolicy(reopened, plan, target(observations.length).key)).policy
    let supportChecks = 0, largestScoreError = 0
    for (const mode of ["EXPLORE", "EXPLOIT"] as const) {
      for (let mask = 1; mask < 16; mask++) {
        const values = [0.75, -0.5, 0.25, 0.5].map((value, index) => (mask & (1 << index)) === 0 ? 0 : value)
        const retained = [0, 1, 2, 3].filter(index => values[index] !== 0)
        const decision = input(plan, observations.length, values, mode)
        const view = yield* selectSchurActivation(plan, policy, decision.features, mode)
        expect(view.status).toBe(mask === 15 ? "FULL" : "MAPPED")
        expect(view.retained).toEqual(retained)
        expect(view.selection.candidateId).toBe(view.reference.candidateId)
        for (const [index, score] of view.selection.scores.entries()) {
          largestScoreError = Math.max(largestScoreError, Math.abs(score.score - view.reference.scores[index]!.score))
        }
        supportChecks++
      }
    }
    expect(supportChecks).toBe(30)
    expect(largestScoreError).toBeLessThan(1e-12)
    expect((yield* reopened.snapshot).canonical.revision).toBe(before.canonical.revision)
    return { outcomes: checked, supportChecks, largestScoreError }
  }).pipe(Effect.provide(layer(root)))
  if (process.env["HSWM_DYNAMIC_SCHUR_PROCESS"]) {
    console.log(JSON.stringify({ evidence: "NATIVE_DYNAMIC_SCHUR_MAP", trainingViews, audits }))
  }
})), 90000)

const corpusPath = process.env["HSWM_SCHUR_BENCHMARK_CORPUS"]
const corpusReport = process.env["HSWM_SCHUR_BENCHMARK_MANIFEST"]
const tokenizerDirectory = process.env["HSWM_SCHUR_BENCHMARK_TOKENIZER"]

it.skipIf(!corpusPath || !corpusReport || !tokenizerDirectory)("measures native and checked Schur paths over pinned Node sources", () =>
  fixture((runtime, root) => Effect.gen(function* () {
    const corpus = yield* Effect.promise(() => readSchurNodeCorpus(corpusReport!, corpusPath!))
    const tokenizerModule = pathToFileURL(resolve(import.meta.dirname,
      "../../_research/completion_evidence_learning_v1/routing-cost-local-tokenizer.mjs")).href
    type PromptCounter = (request: { messages: readonly { role: string; content: string }[] }) => readonly number[]
    const tokenizer = yield* Effect.promise(async () => {
      const loaded = await import(/* @vite-ignore */ tokenizerModule) as { loadRoutingTokenizer(path: string): Promise<PromptCounter> }
      return loaded.loadRoutingTokenizer(tokenizerDirectory!)
    })
    const first = yield* prepareSemanticContext(runtime, spec)
    yield* runtime.submit((yield* prepareActivationInitialization(runtime, first, schurBenchmarkConfig, target(0))).candidate)
    const training = [
      { renderer: "CJS", source: "module.exports = {stagedCost: 1};" },
      { renderer: "ESM", source: "export const stagedCost = 2;" },
      { renderer: "CJS", source: "module.exports = { stagedCost: ; }" },
      { renderer: "ESM", source: "export const malformedCost = ;" },
      { renderer: "CJS", source: "/* " + "staged cost context ".repeat(10) + " */\nmodule.exports = 5;" },
      { renderer: "ESM", source: "/* " + "unseen scope orientation ".repeat(10) + " */\nexport const observedCost = ;" }
    ] as const
    const syntacticHttp = { postJson: () => Effect.succeed(new TextEncoder().encode(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ prediction: "PASSED", uncertainty: "test prediction" }) } }]
    }))) }
    const observedTraining: Array<{ exit: number; decision: string; policySha256: string | undefined }> = []
    for (const [index, example] of training.entries()) {
      const event = JSON.stringify({ fixturePath: "train-" + index, moduleMode: example.renderer, source: example.source })
      const path = join(root, "train-" + index + (example.renderer === "CJS" ? ".cjs" : ".mjs"))
      writeFileSync(path, example.source, { flag: "wx", mode: 0o600 })
      expect(corpus.sources.some(source => source.source === example.source)).toBe(false)
      const plan = yield* prepareSemanticContext(runtime, { ...spec, event })
      const learned = yield* executeActivationLoop(runtime, plan, { mode: "TRAIN", cell,
        target: target(index + 1), decision: { policyKey: target(index).key, mode: "EXPLORE",
          features: schurBenchmarkFeatures(example.renderer, example.source, event) }
      }, {
        http: syntacticHttp, admit: proposal => runtime.submit(proposal.candidate),
        evaluate: () => Effect.sync(() => {
          const exit = observeNodeSyntax(path)
          return { reward: Number(exit === 0), observed: JSON.stringify({ exit, contentSha256: contextHash(example.source) }),
            source: "local:node-syntax-exit/v1", continue: true }
        })
      })
      expect(learned.readback?.atom.key.revisionId).toBe(index + 1)
      observedTraining.push({ exit: JSON.parse(learned.assessment.observed).exit, decision: learned.execution.selection.candidateId,
        policySha256: learned.readback?.atom.content.sha256 })
    }
    const readOnly = makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer(root, "activation-test-journal", schemaBytes, grants)
    const measured = yield* Effect.gen(function* () {
      const frozen = yield* CanonicalAtomV2DurableRuntime
      return yield* compareSchurNodeCost(frozen, spec, target(training.length).key, corpus,
        prompt => tokenizer({ messages: [{ role: "user", content: prompt }] }).length)
    }).pipe(Effect.provide(readOnly))
    expect(measured.rows).toHaveLength(81)
    expect(measured.modelCalls).toBe(0)
    expect(measured.latency.pairedAssemblyDelta.count).toBe(81)
    expect(measured.rows.every(row => row.sourcePolicySha256 === observedTraining.at(-1)?.policySha256)).toBe(true)
    console.log(JSON.stringify({ ...measured, observedTraining }))
  })), 240000)

it("replays the exact pooled wire before admitting and reopening an activation update", () => fixture((runtime, root) => Effect.gen(function* () {
  const seeded = yield* initialize(runtime)
  const plan = yield* prepareSemanticContext(runtime, { ...seeded.spec, event: "해시로 고정된 Node 구문 검사\n".repeat(120) })
  const decisionInput = decision(plan, 0, 1, "EXPLORE")
  const prepared = yield* assembleContextActivation(runtime, plan, decisionInput)
  if (!prepared.assembly) return yield* Effect.fail("Expected a complete native assembly")
  const payload = prepared.assembly.payload
  const committed = contextHash(payload)
  const file = join(root, "pooled-source.mjs")
  const source = "export const scopedSyntax = 1;\n"
  writeFileSync(file, source, { flag: "wx", mode: 0o600 })
  let requests = 0
  const http = { postJson: (request: { readonly body: Uint8Array }) => Effect.sync(() => {
    requests++
    const { messages } = JSON.parse(Buffer.from(request.body).toString("utf8")) as { messages: [{ content: string }] }
    const view = JSON.parse(messages[0].content.split("\n")[1]!) as PooledSemanticContext
    expect(unwrap(expandPooledContext(view, committed))).toEqual(payload)
    return new TextEncoder().encode(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ prediction: "PASSED", uncertainty: "local fixture" }) } }]
    }))
  }) }
  const learned = yield* executeActivationLoop<unknown, never>(runtime, plan, { mode: "TRAIN", decision: decisionInput,
    target: target(1), cell, presentation: "pooled_context_v1" }, {
    http, admit: proposal => runtime.submit(proposal.candidate),
    evaluate: execution => Effect.gen(function* () {
      if (!execution.trace?.transport) return yield* Effect.fail("Expected a recorded pooled wire")
      const { traceContent: _traceContent, ...trace } = execution.trace
      const saved = JSON.parse(Buffer.from(yield* runtime.readContent(trace.requestContent)).toString("utf8")) as {
        prompt: string; promptBytes: number
      }
      const prompt = saved.prompt + "\nunbound model instruction"
      const alternate = yield* runtime.stageContent(trace.requestContent.mediaType, Buffer.from(JSON.stringify({
        ...saved, prompt, promptBytes: Buffer.byteLength(prompt)
      })))
      const forged = yield* runtime.stageContent("application/vnd.hswm.semantic-context-trace-v1+json",
        Buffer.from(JSON.stringify({ ...trace, requestContent: alternate })))
      expect(yield* Effect.either(prepareActivationLearning(runtime, plan, {
        traceContent: forged, reward: 1, observed: "forged", source: "fixture"
      }, target(1)))).toMatchObject({ _tag: "Left", left: { detail: "Stored presentation does not reproduce the complete bounded prompt" } })
      const exit = observeNodeSyntax(file)
      expect(exit).toBe(0)
      return { reward: Number(trace.prediction === "PASSED" && exit === 0), observed: JSON.stringify({ exit, sourceSha256: contextHash(source) }),
        source: "local:node-syntax-exit/v1", continue: true }
    })
  })
  expect(requests).toBe(1)
  expect(learned.status).toBe("UPDATED")
  expect(learned.readback?.policy.feedbackSha256).toBe(learned.proposal?.outcomeContent.sha256)
  const readonly = makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer(root, "activation-test-journal", schemaBytes, grants)
  yield* Effect.gen(function* () {
    const reopened = yield* CanonicalAtomV2DurableRuntime
    const fresh = yield* prepareSemanticContext(reopened, { ...plan.spec, event: "new bound query" })
    const next = decision(fresh, 1, 1, "EXPLOIT")
    const selected = yield* selectContextActivation(reopened, fresh, next)
    expect(selected.policyContent.sha256).toBe(learned.readback?.atom.content.sha256)
    if (process.env["HSWM_RUN_POOLED_PROCESS"] === "1") {
      const child = resolve(import.meta.dirname, "../../src/hswm/effect-runtime/dist/semantic-context-activation-process.js")
      const result = spawnSync(process.execPath, [child], { input: JSON.stringify({
        contract: "hswm-context-activation-cli/v1", action: "select", durableRoot: root,
        journalLineageId: "activation-test-journal", schema: policySchema, spec: fresh.spec,
        expectedPlanSha256: fresh.planSha256, decision: next
      }), encoding: "utf8", timeout: 5000 })
      expect(result.status, result.stderr).toBe(0)
      expect(JSON.parse(result.stdout)).toEqual(selected)
    }
  }).pipe(Effect.provide(readonly))
})), 30000)
