import { execFileSync } from "node:child_process"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Either } from "effect"
import { DataFactory, Parser, Store } from "n3"
import { compileCanonicalAtomV2DurableRdfProjection } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-rdf-projection.js"
import { loadKgVendorEngines } from "../../src/hswm/effect-runtime/src/native-kg-vendor.js"
import { expect, it } from "vitest"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-runtime.js"
import { canonicalAtomV2SchemaContentBytes, decodeCanonicalAtomV2SchemaContent } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-content-bound.js"
import { canonicalAtomV2KeyId, type HSWMCanonicalSchemaV2 } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-schema.js"
import { NodePosixServicesLive } from "../../src/hswm/effect-runtime/src/effect-posix-services.js"
import { type BoundedSubprocess } from "../../src/hswm/effect-runtime/src/effect-bounded-subprocess.js"
import { type PosixFileSystem } from "../../src/hswm/effect-runtime/src/effect-posix-filesystem.js"
import { contextHash, type ContextPlan } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/src/semantic-context-runtime.js"
import { RULE_CONTEXT_ENCODER, encodePairedActivationFeatures, chooseActivation, initializeActivation, decodeActivationPolicy, updateActivation } from "../../src/hswm/effect-runtime/src/semantic-context-activation-domain.js"
import { executeMatchedActivations, prepareMatchedActivationLearning, prepareActivationInitialization, prepareActivationLearning, selectContextActivation, assembleContextActivation, executeContextActivation } from "../../src/hswm/effect-runtime/src/semantic-context-activation-runtime.js"
import { contextActivationProcess } from "../../src/hswm/effect-runtime/src/semantic-context-activation-process.js"
import { schema, spec, key, seedContext, unwrap } from "./semantic-context-fixture.js"

import { executeActivationLoop } from "../../src/hswm/effect-runtime/src/semantic-context-loop-runtime.js"
import { readActivationHistory } from "../../src/hswm/effect-runtime/src/semantic-context-activation-history.js"
import { listRuleActivationUses, readRuleActivationRevision } from "../../src/hswm/effect-runtime/src/semantic-context-history-runtime.js"

it("discovers a zero-reward audit and an unknown outcome from the store without changing W", () => fixture((runtime,root) => Effect.gen(function* () {
  const plan = yield* initialize(runtime)
  const before = (yield* runtime.snapshot).journalHead
  const ids: string[] = []
  for (const mode of ["AUDIT","TRAIN"] as const) {
    const item = yield* executeActivationLoop(runtime,plan,{mode,decision:decision(plan,0,1),target:target(1),cell},{
      http:scripted,evaluate:()=>Effect.succeed({reward:mode==="AUDIT"?0:null,observed:"fixture observation",source:"fixture:observer",continue:true}),
      admit:()=>Effect.die("unchanged use must not submit")
    })
    ids.push(item.outcomeContent.sha256)
    const graph = yield* readRuleActivationRevision(runtime,root,plan,decision(plan,0,1),"relation:door",item.outcomeContent)
    expect(graph["@graph"]).toContainEqual(expect.objectContaining({"@type":"AssessedUse",status:mode==="AUDIT"?"AUDITED":"NO_UPDATE",
      reward:mode==="AUDIT"?0:null,observed:"fixture observation"}))
  }
  const found: string[] = []
  let executions=0, cursor: string | undefined
  do {
    const page = yield* listRuleActivationUses(runtime,root,target(0).key,cursor)
    for (const r of page.records) {
      if ("usageContent" in r && r.usageContent) found.push(r.usageContent.sha256)
      if (r.status==="PREDICTION_ONLY") executions++
    }
    cursor=page.nextAfter ?? undefined
  } while(cursor)
  expect(found.sort()).toEqual(ids.sort())
  expect(executions).toBe(2)
  expect((yield* runtime.snapshot).journalHead).toEqual(before)
})), 30000)

const policySchema: HSWMCanonicalSchemaV2 = { ...schema, kinds: [...schema.kinds, {
  kind: "semantic_context_policy", form: "RELATION", revisionPolicy: "LINEAR", allowedOwners: ["owner:context-test"], minimumArity: 1,
  referenceContracts: [
    { referenceType: "hswm:context-policy:scope", roles: [{ role: "candidate-root", targetKinds: ["semantic_relation"], minimum: 1, maximum: 72 }] },
    { referenceType: "hswm:reference:supersedes", roles: [{ role: "hswm:role:predecessor", targetKinds: ["semantic_context_policy"], minimum: 0, maximum: 1 }] }
  ]
}] }
const schemaBytes = unwrap(canonicalAtomV2SchemaContentBytes(policySchema))
const schemaHash = unwrap(decodeCanonicalAtomV2SchemaContent(schemaBytes)).binding.content.sha256
const layer = (root: string) => makeCanonicalAtomV2DurableRuntimeFileLayer(root, "activation-test-journal", schemaBytes, [{ authorizationRef: "fixture-auth", schemaVersion: schema.schemaVersion, schemaContentSha256: schemaHash, scopes: ["fixture"] }])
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

it("binds both binary responses and the one measurement before proposing a single admitted successor", () => fixture((runtime, root) => Effect.gen(function* () {
  const plan = yield* initialize(runtime)
  let calls = 0
  const http = { postJson: () => Effect.sync(() => {
    const prediction = String(calls++ % 2)
    return new TextEncoder().encode(JSON.stringify({ choices: [{message:{content:JSON.stringify({prediction,uncertainty:"fixture"})}}] }))
  }) }
  const d = decision(plan,0,1)
  const refusedMode = yield* Effect.either(executeMatchedActivations(runtime,plan,{...d,mode:"EXPLOIT"},"repeat",cell,http))
  expect(Either.isLeft(refusedMode)).toBe(true)
  expect(calls).toBe(0)
  const opening = (yield* runtime.snapshot).canonical.revision
  let interrupted = 0
  const partial = yield* Effect.either(executeMatchedActivations(runtime,plan,d,"repeat",cell,{
    postJson: () => Effect.succeed(new TextEncoder().encode(++interrupted === 1 ?
      JSON.stringify({choices:[{message:{content:JSON.stringify({prediction:"0",uncertainty:"fixture"})}}]}) : "broken response"))
  }))
  expect(Either.isLeft(partial)).toBe(true)
  expect(interrupted).toBe(2)
  expect((yield* runtime.snapshot).canonical.revision).toBe(opening)
  const run = yield* executeMatchedActivations(runtime,plan,d,"complement",cell,http)
  const otherRun = yield* executeMatchedActivations(runtime,plan,d,"complement",cell,http)
  const first = run.first.trace?.traceContent, second = run.second.trace?.traceContent
  if (!first || !second || !otherRun.second.trace) return yield* Effect.fail("Missing required trace")
  expect(calls).toBe(4)
  expect(run.first.selection.candidateId).not.toBe(run.second.selection.candidateId)
  const natural = run.first.selection.candidateId, other = run.second.selection.candidateId
  for (const [mode, expected] of [
    ["complement-reversed", [other, natural]], ["repeat", [natural, natural]], ["repeat-other", [other, other]]
  ] as const) {
    const control = yield* executeMatchedActivations(runtime, plan, d, mode, cell, http)
    expect([control.first.selection.candidateId, control.second.selection.candidateId]).toEqual(expected)
    expect(control.first.selection.naturalCandidateId).toBe(natural)
    expect(control.second.selection.firstTrace).toBe(control.first.trace?.traceContent.sha256)
  }
  const measurement = (eventSha256: string) => runtime.stageContent("application/vnd.hswm.matched-binary-observation-v1+json",
    new TextEncoder().encode(JSON.stringify({contract:"hswm-matched-binary-observation/v1",planSha256:plan.planSha256,
      eventSha256,output:"1",evaluator:"fixture"})))
  const feedback = { mode:"complement", first, second, observation:yield* measurement(contextHash(plan.spec.event)) }
  const secondTrace = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(second)))
  const differentBackend = yield* runtime.stageContent(second.mediaType,new TextEncoder().encode(JSON.stringify({
    ...secondTrace,backendConfigurationSha256:contextHash({...cell,model:"OTHER_CONFIG"})
  })))
  const start = (yield* runtime.snapshot).canonical.revision
  for (const bad of [{...feedback,second:differentBackend}, {...feedback,second:first}, {...feedback,mode:"repeat"}, {...feedback,mode:"complement-reversed"}, {...feedback,second:otherRun.second.trace.traceContent},
      {...feedback,observation:yield* measurement("0".repeat(64))}, {...feedback,second:undefined}]) {
    expect(Either.isLeft(yield* Effect.either(prepareMatchedActivationLearning(runtime,plan,bad,target(1))))).toBe(true)
  }
  expect(Either.isLeft(yield* Effect.either(prepareActivationLearning(runtime,plan,{
    traceContent:first,reward:1,observed:"1",source:"single slot"
  },target(1))))).toBe(true)
  const proposal = yield* prepareMatchedActivationLearning(runtime,plan,feedback,target(1))
  expect(proposal.observations.map(s=>s.reward)).toEqual([0,1])
  expect(proposal.policy.arms.map(a=>a.observations)).toEqual([1,1])
  expect((yield* runtime.snapshot).canonical.revision).toBe(start)
  const fromCli = yield* contextActivationProcess({contract:"hswm-context-activation-cli/v1",durableRoot:root,
    journalLineageId:"activation-test-journal",schema:policySchema,spec:plan.spec,expectedPlanSha256:plan.planSha256,
    action:"learn-matched",feedback,target:target(1)})
  expect(fromCli).toEqual(proposal)
  yield* runtime.submit(proposal.candidate)
  const page = yield* readActivationHistory(runtime, root, proposal.policyKey)
  expect(page.executions.map(run => run.executionId)).toEqual(proposal.observations.map(item => item.executionId))
  expect(page.measurement).toMatchObject({ output: "1", evaluator: "fixture" })
  expect((yield* runtime.snapshot).canonical.revision).toBe(start+1)
  expect(Either.isLeft(yield* Effect.either(prepareMatchedActivationLearning(runtime,plan,feedback,target(1))))).toBe(true)
})), 30000)

it("reads policy-named event fields in order and refuses missing, inherited, unbounded or duplicated inputs", () => {
  const cfg={encoderRevision:"event-v1",featureNames:["bias","goalCode","inside"]}
  const event='{"inside":true,"unrelated":"x","goalCode":-1}'
  expect(Either.getOrThrow(encodePairedActivationFeatures(cfg,event))).toEqual({
    encoderRevision:"event-v1",eventSha256:contextHash(event),values:[1,-1,1]})
  for (const invalid of ['{"goalCode":1}', '{"goalCode":"1","inside":true}', '{"goalCode":2,"inside":true}',
    '{"goalCode":-1,"goalCode":1,"inside":true}', '[]']) {
    expect(Either.isLeft(encodePairedActivationFeatures(cfg,invalid))).toBe(true)
  }
  expect(Either.isLeft(encodePairedActivationFeatures({...cfg,featureNames:["bias","constructor"]},"{}"))).toBe(true)
})

it("reopens the graph encoder for named-feature CLI selection and actual feedback", () => fixture((runtime,root) => Effect.gen(function* () {
  yield* initialize(runtime)
  const namedSpec={...spec,event:'{"signal":-1}'}
  const plan=yield* prepareSemanticContext(runtime,namedSpec)
  const input={policyKey:target(0).key,features:"EVENT_FIELDS",mode:"EXPLORE"}
  const args={contract:"hswm-context-activation-cli/v1",durableRoot:root,journalLineageId:"activation-test-journal",
    schema:policySchema,spec:namedSpec,expectedPlanSha256:plan.planSha256}
  const cli=yield* contextActivationProcess({...args,action:"select",decision:input})
  expect(cli).toMatchObject({featureSource:"EVENT_FIELDS",features:{values:[1,-1],eventSha256:contextHash(namedSpec.event)}})
  const executed=yield* executeContextActivation(runtime,plan,input,cell,scripted)
  if (!executed.trace) return yield* Effect.fail("missing executed selection")
  const proposal=yield* prepareActivationLearning(runtime,plan,{traceContent:executed.trace.traceContent,
    source:"fixture",observed:"observed",reward:1},target(1))
  yield* runtime.submit(proposal.candidate)
  expect(proposal.policy.arms.find(a=>a.candidateId===executed.selection.candidateId)?.b).toEqual([1,-1])
  const badPlan=yield* prepareSemanticContext(runtime,{...spec,event:'{"other":1}'})
  let calls=0
  const bad=yield* Effect.either(executeContextActivation(runtime,badPlan,{...input,policyKey:target(1).key},cell,{
    postJson:()=>{calls++;return scripted.postJson()}
  }))
  expect(Either.isLeft(bad)).toBe(true)
  expect(calls).toBe(0)
})))

it("weakens an optional rule in one context, preserves its history and uses the admitted successor after restart", () => fixture((runtime, root) => Effect.gen(function* () {
  const optional = { ...spec, candidates: spec.candidates.map(c => ({ ...c, relationUids: c.relationUids.slice(0, 1) })) }
  const event = (signal: number) => JSON.stringify({ contextId: signal === 1 ? "schedule" : "access" })
  const original = yield* prepareSemanticContext(runtime, optional)
  const initial = yield* prepareActivationInitialization(runtime, original, { encoderRevision: RULE_CONTEXT_ENCODER, featureNames: ["schedule", "access"], alpha: 3 }, target(0))
  yield* runtime.submit(initial.candidate)
  const sources = (yield* runtime.snapshot).canonical.atoms.filter(a => a.kind !== "semantic_context_policy")
  const auditPlan = yield* prepareSemanticContext(runtime, { ...optional, event: event(-1) })
  const audit = yield* executeActivationLoop(runtime, auditPlan, { mode: "AUDIT", decision: {
    policyKey: target(0).key, features: "CONTEXT_ID", mode: "EXPLOIT" }, cell, target: target(1) },
    { http: scripted, admit: () => Effect.fail("AUDIT unexpectedly tried to admit"), evaluate: () => Effect.succeed({
      reward: null, observed: "audit only", source: "fixture:review", continue: true }) })
  expect(audit.status).toBe("AUDITED")
  const cases = [
    { signal: -1, mode: "EXPLOIT", candidate: "door", reward: 1 },
    { signal: 1, mode: "EXPLOIT", candidate: "door", reward: 1 },
    { signal: 1, mode: "EXPLORE", candidate: "calendar", reward: 0.8 },
    { signal: 1, mode: "EXPLOIT", candidate: "door", reward: 0 }
  ] as const
  for (const [revision, item] of cases.entries()) {
    const plan = yield* prepareSemanticContext(runtime, { ...optional, event: event(item.signal) })
    const result = yield* executeActivationLoop(runtime, plan, {
      mode: "TRAIN", decision: { policyKey: target(revision).key, features: "CONTEXT_ID", mode: item.mode }, cell,
      target: target(revision + 1)
    }, { http: scripted, admit: p => runtime.submit(p.candidate),
      evaluate: () => Effect.succeed({ reward: item.reward, observed: "scripted outcome " + revision, source: "fixture:rule-review", continue: true }) })
    expect(result.status).toBe("UPDATED")
    expect(result.execution.selection.candidateId).toBe(item.candidate)
  }
  const common = { contract: "hswm-context-activation-cli/v1", durableRoot: root, journalLineageId: "activation-test-journal", schema: policySchema }
  const reopen = (request: unknown): unknown => JSON.parse(execFileSync(
    join(import.meta.dirname, "../../src/hswm/effect-runtime/bin/hswm-activation"), [],
    { input: JSON.stringify(request), encoding: "utf8", timeout: 20000, maxBuffer: 2 * 1024 * 1024 }))
  const receipt = { ...common, action: "read-execution", policyKey: target(0).key, traceContent: audit.execution.trace?.traceContent }
  expect(reopen(receipt)).toMatchObject({ policyKey: target(0).key, execution: { candidateId: "door", event: event(-1), prediction: "observed" } })
  expect(Either.isLeft(yield* Effect.either(contextActivationProcess({ ...receipt, policyKey: target(1).key })))).toBe(true)
  const last = yield* readActivationHistory(runtime, root, target(4).key)
  expect(reopen({ ...common, action: "history", policyKey: target(4).key })).toEqual(last)
  expect(last.predecessor).toEqual(target(3).key)
  expect(last.feedback).toMatchObject({ observed: "scripted outcome 3", source: "fixture:rule-review", reward: 0 })
  const run = last.executions[0]
  expect(run?.before.find(s => s.candidateId === "door")?.mean).toBeCloseTo(1 / 2)
  expect(run?.after.find(s => s.candidateId === "door")?.mean).toBeCloseTo(1 / 3)
  expect(run?.frames).toEqual(expect.arrayContaining([expect.objectContaining({
    relation: expect.objectContaining({ key: key("relation:door"), semantic: expect.objectContaining({ semanticText: "Allow only with valid key; deny broken key." }) }),
    roles: expect.arrayContaining([expect.objectContaining({ role: "exception", key: key("door:exception") })])
  })]))
  for (const signal of [1, -1]) {
    const plan = yield* prepareSemanticContext(runtime, { ...optional, event: event(signal) })
    const assembly = reopen({ ...common, spec: plan.spec, action: "assemble", expectedPlanSha256: plan.planSha256,
      decision: { policyKey: target(4).key, features: "CONTEXT_ID", mode: "EXPLOIT" } })
    expect(assembly).toMatchObject({ selection: { candidateId: signal === 1 ? "calendar" : "door", policyKey: target(4).key,
      scores: expect.arrayContaining([expect.objectContaining({ candidateId: "door", mean: expect.closeTo(signal === 1 ? 1 / 3 : 1 / 2) })]) },
      assembly: { payload: { frames: [ { relation: { key: key("relation:mandatory") } }, { relation: { key: key(signal === 1 ? "relation:calendar" : "relation:door") } } ] } } })
  }
  const unused = yield* readActivationHistory(runtime, root, target(0).key, key("relation:calendar"))
  expect(unused.rule).toMatchObject({ key: key("relation:calendar"), body: { semanticText: "calendar relation" } })
  expect(unused.executions).toHaveLength(0)
  expect(Either.isLeft(yield* Effect.either(readActivationHistory(runtime, root, target(4).key, key("relation:companion"))))).toBe(true)
  for (const revision of [3, 2, 1, 0]) {
    const archived = yield* readActivationHistory(runtime, root, target(revision).key)
    expect(archived.predecessor).toEqual(revision === 0 ? null : target(revision - 1).key)
    expect(archived.executions.length).toBe(revision === 0 ? 0 : 1)
  }
  const unknown = yield* prepareSemanticContext(runtime, { ...optional, event: '{"contextId":"unknown"}' })
  expect(Either.isLeft(yield* Effect.either(selectContextActivation(runtime, unknown, { features: "CONTEXT_ID", mode: "EXPLOIT", policyKey: target(4).key })))).toBe(true)
  const known = yield* prepareSemanticContext(runtime, { ...optional, event: event(1) })
  expect(Either.isLeft(yield* Effect.either(selectContextActivation(runtime, known, { mode: "EXPLOIT", policyKey: target(4).key,
    features: { encoderRevision: RULE_CONTEXT_ENCODER, eventSha256: contextHash(known.spec.event), values: [0, 1] } })))).toBe(true)
  const fresh = yield* prepareSemanticContext(runtime, optional)
  expect(Either.isLeft(yield* Effect.either(selectContextActivation(runtime, fresh, decision(fresh, 3, 1))))).toBe(true)
  for (const missing of [target(5).key, key("relation:door"), { ...target(4).key, lineageId: "other" }]) {
    expect(Either.isLeft(yield* Effect.either(readActivationHistory(runtime, root, missing)))).toBe(true)
  }
  expect((yield* runtime.snapshot).canonical.atoms.filter(a => a.kind !== "semantic_context_policy")).toEqual(sources)
  const rdf = yield* compileCanonicalAtomV2DurableRdfProjection(runtime)
  const store = new Store(new Parser({ format: "N-Quads" }).parse(new TextDecoder().decode(rdf.projection.nquads)))
  const { QueryEngine } = yield* loadKgVendorEngines
  const query = readFileSync(join(import.meta.dirname, "../../ontology/queries/hswm_contextual_forgetting/history.rq"), "utf8")
  const result = yield* Effect.promise(() => new QueryEngine().query(query, { sources: [store], fetch: () => Promise.reject("Local dataset only") }))
  if (result.resultType !== "bindings") return yield* Effect.fail("Expected SPARQL SELECT bindings")
  const rows = yield* Effect.promise(() => result.execute().then(stream => stream.toArray()))
  const column = (name: string) => DataFactory.variable(name)
  const door = sources.find(a => a.key.atomUid === "relation:door")
  const versions = rows.filter(row => row.get(column("ruleKey"))?.value === canonicalAtomV2KeyId(key("relation:door")))
  expect(versions).toHaveLength(5)
  for (const revision of [0, 1, 2, 3, 4]) {
    const policyKey = canonicalAtomV2KeyId(target(revision).key)
    const row = versions.find(binding => binding.get(column("policyKey"))?.value === policyKey)
    expect(row, policyKey).toBeDefined()
    expect(row?.get(column("parentKey"))?.value).toBe(revision === 0 ? undefined : canonicalAtomV2KeyId(target(revision - 1).key))
    expect(row?.get(column("sourceHash"))?.value).toBe(door?.content.sha256)
    if (revision === 4) expect(row?.get(column("evidenceHash"))?.value).toBe(last.policy.feedbackSha256)
  }
  if (last.policy.feedbackSha256 === null) return yield* Effect.fail("Missing test feedback digest")
  const blob = join(root, "objects", last.policy.feedbackSha256)
  chmodSync(blob, 0o600)
  writeFileSync(blob, "{}")
  chmodSync(blob, 0o400)
  const damaged = yield* Effect.either(readActivationHistory(runtime, root, target(4).key))
  expect(damaged).toMatchObject({ _tag: "Left", left: { reason: "CONTENT_CORRUPT" } })
})), 60000)
