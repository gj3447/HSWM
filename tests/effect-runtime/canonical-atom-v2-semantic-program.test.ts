import { closeSync, fsyncSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { execFile, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"

import { expect, it } from "@effect/vitest"
import { Effect, Either, Layer } from "effect"

import { parseJson } from "../../src/hswm/effect-runtime/src/adaptive-domain.js"
import { compareCanonicalAtomV2Keys, initialCanonicalAtomV2State, validateCanonicalAtomV2State, validateHSWMCanonicalSchemaV2 } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-domain.js"
import { AdaptiveExecutorError, type AdaptiveHttpClientShape } from "../../src/hswm/effect-runtime/src/adaptive-executor.js"
import { BoundedSubprocess } from "../../src/hswm/effect-runtime/src/effect-bounded-subprocess.js"
import { NodePosixFileSystemLive } from "../../src/hswm/effect-runtime/src/effect-posix-filesystem.js"
import { makeFileComposedContinuationClaim } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-composed-continuation-claim.js"
import { canonicalAtomV2EnvelopeBytes, canonicalAtomV2SchemaContentBytes, decodeCanonicalAtomV2SchemaContent, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput, type CanonicalAtomV2ContentAuthorizationGrant, type CanonicalAtomV2WriteContentBinding } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-content-bound.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer, type CanonicalAtomV2DurableReceipt } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-runtime.js"
import { applyCanonicalAtomV2StateJournalCommit, canonicalAtomV2StateCommitmentBytes, canonicalAtomV2StateJournalRecordBytes,
  decodeCanonicalAtomV2StateJournalRecordBytes, type CanonicalAtomV2StateJournalCommit,
  type CanonicalAtomV2StateJournalRecordDescriptor } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-state-journal.js"
import { makeCanonicalAtomV2StateJournalReadOnlyFileStoreLayer } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-state-journal-file.js"
import { CanonicalAtomV2StateJournalStore } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-state-journal-store.js"
import { canonicalAtomV2ReferenceGrantDecision } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-guards.js"
import { validateCanonicalAtomV2ContentGrantConfiguration } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-content-runtime.js"
import { CanonicalAtomV2ContentStoreError } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-content.js"
import { HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, learnLlmSemanticRelation, readLlmSemanticFrame, readLlmSemanticTraceForFrame, stageLlmSemanticOutcome, type LlmSemanticCell, type SemanticOutcome, type SemanticReadFrame, type SemanticRelationContent } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-llm-semantic-runtime.js"
import { HSWM_COMPOSED_PROGRAM_FORMATION_REFERENCE, HSWM_COMPOSED_SEMANTIC_PROGRAM_MEDIA_TYPE, HSWM_COMPOSED_SEMANTIC_PROGRAM_REFERENCE, HSWM_SEMANTIC_PROGRAM_KIND, HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, HSWM_SEMANTIC_PROGRAM_OPCODE, HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, resolveCurrentSemanticAtom } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-semantic-program.js"
import { prepareSemanticCoalition, SEMANTIC_COALITION_BINDING, SEMANTIC_COALITION_OFFER_KIND, SEMANTIC_COALITION_OFFER_MEDIA } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-semantic-coalition.js"
import { ComposedSemanticProgramFailure, HSWM_COMPOSED_PROGRAM_FAILURE_MEDIA_TYPE,
  continueScopedComposedSemanticProgram, describeComposedSemanticProgramScope, runComposedSemanticProgram, runComposedSemanticProgramWithEvidence,
  runScopedComposedSemanticProgram, runSemanticProgram, type ComposedContinuationClaim, type ComposedSemanticProgramAuthorization, type ComposedSemanticProgramExecution } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-semantic-program-runtime.js"
import { HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION, HSWM_CANONICAL_SCHEMA_V2_CONTRACT_VERSION, HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION, HSWM_SUPERSEDES_REFERENCE_ROLE, HSWM_SUPERSEDES_REFERENCE_TYPE, canonicalAtomV2KeyId, type CanonicalAtomV2, type CanonicalAtomV2Key, type CanonicalAtomV2Reference, type HSWMCanonicalSchemaV2 } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-schema.js"

const encoder = new TextEncoder()
const schemaVersion = "hswm:test:semantic-program:v1"
const lineageId = "lineage:semantic-program:test"
const authorizationRef = "authorization:semantic-program:test"
const scope = "scope:semantic-program:test"
const owner = "owner:semantic-program"
const groupOwner = "owner:semantic-program-group"
const semanticRole = "hswm:semantic:role"
const key = (atomUid: string, revisionId = 0): CanonicalAtomV2Key => ({ schemaVersion, lineageId, atomUid, revisionId })

const schema: HSWMCanonicalSchemaV2 = {
  _tag: "HSWMCanonicalSchemaV2", contractVersion: HSWM_CANONICAL_SCHEMA_V2_CONTRACT_VERSION, schemaVersion,
  scientificStatus: "UNJUDGED", bootstrapTrustStatement: "Bounded graph-program test fixture; no learning or efficacy claim.",
  owners: [
    { address: owner, obligation: "Owns fixture graph program and relations." },
    { address: groupOwner, obligation: "Owns the independently scoped fixture group." }
  ],
  kinds: [
    { kind: "semantic_participant", form: "ENTITY", revisionPolicy: "LINEAR", allowedOwners: [owner], minimumArity: 0,
      referenceContracts: [{ referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, roles: [
        { role: HSWM_SUPERSEDES_REFERENCE_ROLE, targetKinds: ["semantic_participant"], minimum: 0, maximum: 1 }
      ] }] },
    { kind: "semantic_relation", form: "RELATION", revisionPolicy: "LINEAR", allowedOwners: [owner], minimumArity: 3, referenceContracts: [
      { referenceType: semanticRole, roles: [
        ...["subject", "context", "evidence"].map(role => ({ role, targetKinds: ["semantic_participant"], minimum: 1, maximum: 1 })),
        { role: "exception", targetKinds: ["semantic_participant"], minimum: 0, maximum: 2 }
      ] },
      { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, roles: [{ role: HSWM_SUPERSEDES_REFERENCE_ROLE, targetKinds: ["semantic_relation"], minimum: 0, maximum: 1 }] }
    ] },
    { kind: SEMANTIC_COALITION_OFFER_KIND, form: "RELATION", revisionPolicy: "LINEAR", allowedOwners: [owner, groupOwner], minimumArity: 2, referenceContracts: [
      { referenceType: SEMANTIC_COALITION_BINDING, roles: [
        { role: "context", targetKinds: ["semantic_participant"], minimum: 1, maximum: 1 },
        { role: "member", targetKinds: [HSWM_SEMANTIC_PROGRAM_KIND], minimum: 1, maximum: 1 }
      ] },
      { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, roles: [{ role: HSWM_SUPERSEDES_REFERENCE_ROLE, targetKinds: [SEMANTIC_COALITION_OFFER_KIND], minimum: 0, maximum: 1 }] }
    ] },
    { kind: HSWM_SEMANTIC_PROGRAM_KIND, form: "RELATION", revisionPolicy: "LINEAR", allowedOwners: [owner, groupOwner], minimumArity: 1, referenceContracts: [
      { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, roles: ["a", "b"].map(role => ({ role, targetKinds: ["semantic_relation"], minimum: 0, maximum: 1 })) },
      { referenceType: HSWM_COMPOSED_SEMANTIC_PROGRAM_REFERENCE, roles: ["group", "leaf", "copy"].map(role => ({ role, targetKinds: [HSWM_SEMANTIC_PROGRAM_KIND], minimum: 0, maximum: 1 })) },
      { referenceType: HSWM_COMPOSED_PROGRAM_FORMATION_REFERENCE, roles: [
        { role: "context", targetKinds: ["semantic_participant"], minimum: 0, maximum: 1 },
        { role: "offer", targetKinds: [SEMANTIC_COALITION_OFFER_KIND], minimum: 0, maximum: 4 }
      ] },
      { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, roles: [{ role: HSWM_SUPERSEDES_REFERENCE_ROLE, targetKinds: [HSWM_SEMANTIC_PROGRAM_KIND], minimum: 0, maximum: 1 }] }
    ] }
  ]
}
const schemaBytes = canonicalAtomV2SchemaContentBytes(schema)
if (Either.isLeft(schemaBytes)) throw new Error("fixture schema invalid")
const schemaContent = decodeCanonicalAtomV2SchemaContent(schemaBytes.right)
if (Either.isLeft(schemaContent)) throw new Error("fixture schema unbound")
const grants = (): ReadonlyArray<CanonicalAtomV2ContentAuthorizationGrant> => [
  { authorizationRef, schemaVersion, schemaContentSha256: schemaContent.right.binding.content.sha256,
    scopes: [scope], allowedWriteOwners: [owner, groupOwner] }
]
const layer = (root: string) => makeCanonicalAtomV2DurableRuntimeFileLayer(root, "journal:semantic-program:test", schemaBytes.right, grants())

const atom = (uid: string, kind: string, content: CanonicalAtomV2["content"], references: ReadonlyArray<CanonicalAtomV2Reference> = [], revisionId = 0, observedAfterBootstrap = false): CanonicalAtomV2 => ({
  _tag: "CanonicalAtomV2", contractVersion: HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION, key: key(uid, revisionId), kind,
  responsibilityOwner: owner, content, provenance: revisionId === 0 ? (observedAfterBootstrap ? { mode: "OBSERVATION", evidenceSha256: "a".repeat(64), sourceRef: null } : { mode: "BOOTSTRAP", evidenceSha256: "a".repeat(64), sourceRef: null }) : { mode: "DERIVATION", evidenceSha256: "b".repeat(64), sourceRef: key(uid, revisionId - 1) },
  lifecycle: "ADMITTED", references
})
const binding = (value: CanonicalAtomV2): CanonicalAtomV2WriteContentBinding => {
  const described = describeCanonicalAtomV2Envelope(value)
  if (Either.isLeft(described)) throw new Error("fixture envelope invalid")
  return { key: value.key, payload: value.content, envelope: described.right }
}
const relationPayload = (label: string) => ({ semanticText: `semantic ${label}`, disposition: "fixture", uncertainty: "unknown", exceptionRefs: [], trace: null, outcome: null })
const semanticRefs = (subject: CanonicalAtomV2, context: CanonicalAtomV2, evidence: CanonicalAtomV2): ReadonlyArray<CanonicalAtomV2Reference> => ["subject", "context", "evidence"].map((role, index) => ({ referenceType: semanticRole, role, target: [subject, context, evidence][index]!.key }))
const programContent = (roles: ReadonlyArray<"a" | "b">) => ({ contract: "hswm-semantic-program/v1", steps: roles.map(role => ({ role, event: `event:${role}`, kernelId: "kernel:fixture", opcode: HSWM_SEMANTIC_PROGRAM_OPCODE })) })

const submit = (runtime: CanonicalAtomV2DurableRuntime["Type"], writes: ReadonlyArray<CanonicalAtomV2>, transitionId: string, readSet: ReadonlyArray<CanonicalAtomV2Key> = []) => Effect.gen(function* () {
  const snapshot = yield* runtime.snapshot
  return yield* runtime.submit(makeCanonicalAtomV2ContentBoundInput(runtime.schemaContent.content.sha256, {
    _tag: "CommitCanonicalAtomsV2", contractVersion: HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION, transitionId,
    expectedStateRevision: snapshot.canonical.revision, schemaVersion, actorClaim: "fixture:semantic-program", authorizationRef, scope,
    decidedAt: "2026-09-28T00:00:00.000Z", traceRef: null, readSet, writes, provenanceSha256: "c".repeat(64)
  }, writes.map(binding)))
})

const seed = Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime
  const subject = atom("subject", "semantic_participant", yield* runtime.stageContent("application/json", encoder.encode("subject")))
  const context = atom("context", "semantic_participant", yield* runtime.stageContent("application/json", encoder.encode("context")))
  const evidence = atom("evidence", "semantic_participant", yield* runtime.stageContent("application/json", encoder.encode("evidence")))
  const a = atom("relation:a", "semantic_relation", yield* runtime.stageContent(HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, encoder.encode(JSON.stringify(relationPayload("a")))), semanticRefs(subject, context, evidence))
  const b = atom("relation:b", "semantic_relation", yield* runtime.stageContent(HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, encoder.encode(JSON.stringify(relationPayload("b")))), semanticRefs(subject, context, evidence))
  const program = atom("program:order", HSWM_SEMANTIC_PROGRAM_KIND, yield* runtime.stageContent(HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, encoder.encode(JSON.stringify(programContent(["a", "b"])))), [
    { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "a", target: a.key },
    { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "b", target: b.key }
  ])
  yield* submit(runtime, [subject, context, evidence, a, b, program], "seed:semantic-program")
})

const cell: LlmSemanticCell = { base_url: "https://fixture.invalid/v1", model: "fixture", max_tokens: 64 }
const noSubprocess = Layer.succeed(BoundedSubprocess, BoundedSubprocess.of({ observe: () => Effect.die("fixture does not launch subprocesses") }))
const response = () => encoder.encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction: "fixture", uncertainty: "fixture" }) } }] }))
const withRoot = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) => {
  const root = mkdtempSync(join(tmpdir(), "hswm-semantic-program-"))
  return use(root).pipe(Effect.ensuring(Effect.sync(() => rmSync(root, { recursive: true, force: true }))))
}

it.effect("uses a durable program revision to change invocation order after reopen without changing host code", () => withRoot(root => {
  const events: string[] = []
  const models: string[] = []
  const liveCell = { ...cell }
  const http: AdaptiveHttpClientShape = { postJson: request => Effect.sync(() => {
    const outer = JSON.parse(new TextDecoder().decode(request.body)) as { messages: Array<{ content: string }> }
    const prompt = JSON.parse(outer.messages[0]!.content) as { frame: { event: string } }
    events.push(prompt.frame.event)
    models.push((outer as { model?: string }).model ?? "")
    if (events.length === 1) liveCell.model = "mutated-after-first-request"
    return response()
  }) }
  const run = () => runSemanticProgram({ programUid: "program:order", maximumSteps: 2, http, kernels: { "kernel:fixture": liveCell } })
  return seed.pipe(
    Effect.provide(layer(root)),
    Effect.andThen(Effect.gen(function* () {
      const first = yield* run()
      expect(first.traces.map(row => row.role)).toEqual(["a", "b"])
      expect(first.programKey.revisionId).toBe(0)
      const runtime = yield* CanonicalAtomV2DurableRuntime
      const state = yield* runtime.snapshot
      const previous = state.canonical.atoms.find(value => value.key.atomUid === "program:order" && value.key.revisionId === 0)!
      const a = state.canonical.atoms.find(value => value.key.atomUid === "relation:a")!
      const b = state.canonical.atoms.find(value => value.key.atomUid === "relation:b")!
      const revised = atom("program:order", HSWM_SEMANTIC_PROGRAM_KIND, yield* runtime.stageContent(HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, encoder.encode(JSON.stringify(programContent(["b", "a"])))), [
        { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: previous.key },
        { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "b", target: b.key },
        { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "a", target: a.key }
      ], 1)
      yield* submit(runtime, [revised], "revise:semantic-program", [previous.key, a.key, b.key])
    }).pipe(Effect.provide(layer(root)))),
    Effect.andThen(run().pipe(Effect.provide(layer(root)))),
    Effect.tap(second => Effect.sync(() => {
      expect(second.programKey.revisionId).toBe(1)
      expect(second.traces.map(row => row.role)).toEqual(["b", "a"])
      expect(events).toEqual(["event:a", "event:b", "event:b", "event:a"])
      expect(models.slice(0, 2)).toEqual(["fixture", "fixture"])
    }))
  )
}).pipe(Effect.provide(noSubprocess)))

it.effect("rejects invalid program content before a network call and stops before a later dispatch when graph state drifts", () => withRoot(root => {
  let calls = 0
  const http: AdaptiveHttpClientShape = { postJson: () => Effect.sync(() => { calls += 1; return response() }) }
  return seed.pipe(Effect.provide(layer(root)), Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const invalid = yield* runtime.stageContent(HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, encoder.encode(JSON.stringify({ contract: "hswm-semantic-program/v1", steps: [{ role: "a", event: "e", kernelId: "kernel:fixture", opcode: "UNKNOWN" }, { role: "b", event: "e", kernelId: "kernel:fixture", opcode: HSWM_SEMANTIC_PROGRAM_OPCODE }] })))
    const a = (yield* runtime.snapshot).canonical.atoms.find(value => value.key.atomUid === "relation:a")!
    const b = (yield* runtime.snapshot).canonical.atoms.find(value => value.key.atomUid === "relation:b")!
    const bad = atom("program:bad", HSWM_SEMANTIC_PROGRAM_KIND, invalid, [
      { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "a", target: a.key },
      { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "b", target: b.key }
    ], 0, true)
    yield* submit(runtime, [bad], "seed:bad-program", [a.key, b.key])
    const outOfOrder = atom("program:out-of-order", HSWM_SEMANTIC_PROGRAM_KIND, yield* runtime.stageContent(HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, encoder.encode(JSON.stringify(programContent(["a", "b"])))), [
      { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "b", target: b.key },
      { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "a", target: a.key }
    ], 0, true)
    yield* submit(runtime, [outOfOrder], "seed:out-of-order-program", [a.key, b.key])
    const rejected = yield* runSemanticProgram({ programUid: "program:bad", maximumSteps: 2, http, kernels: { "kernel:fixture": cell } }).pipe(Effect.either)
    const rejectedOrder = yield* runSemanticProgram({ programUid: "program:out-of-order", maximumSteps: 2, http, kernels: { "kernel:fixture": cell } }).pipe(Effect.either)
    expect(Either.isLeft(rejected)).toBe(true)
    expect(Either.isLeft(rejectedOrder)).toBe(true)
    expect(calls).toBe(0)
    let drifted = false
    const driftingHttp: AdaptiveHttpClientShape = { postJson: () => Effect.gen(function* () {
      calls += 1
      if (!drifted) {
        drifted = true
        const current = yield* runtime.snapshot.pipe(Effect.orDie)
        const prior = current.canonical.atoms.find(value => value.key.atomUid === "relation:a")!
        const successor = atom("relation:a", "semantic_relation", yield* runtime.stageContent(HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, encoder.encode(JSON.stringify(relationPayload("drift")))).pipe(Effect.orDie), [
          { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: prior.key },
          ...prior.references.filter(ref => ref.referenceType !== HSWM_SUPERSEDES_REFERENCE_TYPE)
        ], 1)
        yield* submit(runtime, [successor], "drift:relation", [prior.key, ...prior.references.map(ref => ref.target)]).pipe(Effect.orDie)
      }
      return response()
    }) }
    const stopped = yield* runSemanticProgram({ programUid: "program:order", maximumSteps: 2, http: driftingHttp, kernels: { "kernel:fixture": cell } }).pipe(Effect.either)
    expect(Either.isLeft(stopped)).toBe(true)
    expect(calls).toBe(1)
    const stale = yield* runSemanticProgram({ programUid: "program:order", maximumSteps: 2, http, kernels: { "kernel:fixture": cell } }).pipe(Effect.either)
    expect(Either.isLeft(stale)).toBe(true)
    expect(calls).toBe(1)

    const afterDrift = (yield* runtime.snapshot).canonical.atoms.find(value => value.key.atomUid === "relation:a" && value.key.revisionId === 1)!
    const finalProgram = atom("program:final", HSWM_SEMANTIC_PROGRAM_KIND, yield* runtime.stageContent(HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, encoder.encode(JSON.stringify(programContent(["a"])))), [
      { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "a", target: afterDrift.key }
    ], 0, true)
    yield* submit(runtime, [finalProgram], "seed:final-program", [afterDrift.key])
    let finalCalls = 0
    const finalDriftHttp: AdaptiveHttpClientShape = { postJson: () => Effect.gen(function* () {
      finalCalls += 1
      const current = yield* runtime.snapshot.pipe(Effect.orDie)
      const prior = current.canonical.atoms.find(value => value.key.atomUid === "relation:a" && value.key.revisionId === 1)!
      const successor = atom("relation:a", "semantic_relation", yield* runtime.stageContent(HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, encoder.encode(JSON.stringify(relationPayload("final-drift")))).pipe(Effect.orDie), [
        { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: prior.key },
        ...prior.references.filter(ref => ref.referenceType !== HSWM_SUPERSEDES_REFERENCE_TYPE)
      ], 2)
      yield* submit(runtime, [successor], "drift:final-relation", [prior.key, ...prior.references.map(ref => ref.target)]).pipe(Effect.orDie)
      return response()
    }) }
    const finalStopped = yield* runSemanticProgram({ programUid: "program:final", maximumSteps: 1, http: finalDriftHttp, kernels: { "kernel:fixture": cell } }).pipe(Effect.either)
    expect(Either.isLeft(finalStopped)).toBe(true)
    expect(finalCalls).toBe(1)
  }).pipe(Effect.provide(layer(root)))))
}).pipe(Effect.provide(noSubprocess)))

const composition = (
  runtime: CanonicalAtomV2DurableRuntime["Type"],
  uid: string,
  members: ReadonlyArray<readonly [string, CanonicalAtomV2Key]>,
  declaredRoles = members.map(([role]) => role)
) => Effect.gen(function* () {
  const content = yield* runtime.stageContent(HSWM_COMPOSED_SEMANTIC_PROGRAM_MEDIA_TYPE,
    encoder.encode(JSON.stringify({ contract: "hswm-composed-semantic-program/v1", members: declaredRoles })))
  const edges = members.map(([role, target]) => ({ referenceType: HSWM_COMPOSED_SEMANTIC_PROGRAM_REFERENCE, role, target }))
  return atom(uid, HSWM_SEMANTIC_PROGRAM_KIND, content, edges, 0, true)
})

const seedComposition = Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime
  const leaf = key("program:order")
  const group = { ...(yield* composition(runtime, "program:group", [["leaf", leaf]])), responsibilityOwner: groupOwner }
  const root = yield* composition(runtime, "program:root", [["group", group.key], ["copy", leaf]])
  const cycle = yield* composition(runtime, "program:cycle", [["leaf", key("program:cycle")]])
  const wrongOrder = yield* composition(runtime, "program:invalid-order", [["group", group.key], ["copy", leaf]], ["copy", "group"])
  const original = (yield* runtime.snapshot).canonical.atoms.find(value => value.key.atomUid === "relation:a")!
  const badRelation = atom("relation:invalid-content", "semantic_relation",
    yield* runtime.stageContent(HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, encoder.encode("{}")), original.references, 0, true)
  const badProgram = atom("program:bad-leaf", HSWM_SEMANTIC_PROGRAM_KIND,
    yield* runtime.stageContent(HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, encoder.encode(JSON.stringify(programContent(["a"])))),
    [{ referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "a", target: badRelation.key }], 0, true)
  const badLast = yield* composition(runtime, "program:bad-last-member", [["group", group.key], ["copy", badProgram.key]])
  yield* submit(runtime, [group, root, cycle, wrongOrder, badRelation, badProgram, badLast],
    "seed:composed-programs", [leaf, ...original.references.map(ref => ref.target)])
})

const reviseLeaf = (runtime: CanonicalAtomV2DurableRuntime["Type"]) => Effect.gen(function* () {
  const previous = key("program:order")
  const relation = key("relation:a")
  const content = yield* runtime.stageContent(HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, encoder.encode(JSON.stringify(programContent(["a"]))))
  const successor = atom("program:order", HSWM_SEMANTIC_PROGRAM_KIND, content, [
    { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: previous },
    { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "a", target: relation }
  ], 1)
  yield* submit(runtime, [successor], "revise:composed-leaf", [previous, relation])
})

it.effect("executes a reopened depth-two program with ordered role paths and the exact ancestor owners", () => withRoot(root => {
  const events: Array<string> = []
  const http: AdaptiveHttpClientShape = { postJson: request => Effect.sync(() => {
    const wire = JSON.parse(new TextDecoder().decode(request.body)) as { messages: [{ content: string }] }
    const prompt = JSON.parse(wire.messages[0].content) as { frame: { event: string } }
    events.push(prompt.frame.event)
    return response()
  }) }
  const input = { programUid: "program:root", maximumDepth: 2, maximumSteps: 4, kernels: { "kernel:fixture": cell }, http }
  const run = (overrides = {}) => runComposedSemanticProgram({ ...input, ...overrides })
  return seed.pipe(Effect.andThen(seedComposition), Effect.provide(layer(root)), Effect.andThen(Effect.gen(function* () {
    const rejected = [
      yield* run({ maximumDepth: 1 }).pipe(Effect.either),
      yield* run({ maximumSteps: 3 }).pipe(Effect.either),
      yield* run({ programUid: "program:invalid-order" }).pipe(Effect.either),
      yield* run({ programUid: "program:cycle" }).pipe(Effect.either),
      yield* run({ programUid: "program:bad-last-member" }).pipe(Effect.either),
      yield* run({ inputEvent: "a".repeat(8_192) }).pipe(Effect.either),
      yield* run({ kernels: {} }).pipe(Effect.either)
    ]
    expect(rejected.map(result => Either.isLeft(result) && "code" in result.left ? result.left.code : null)).toEqual([
      "COMPOSITION_LIMIT", "COMPOSITION_LIMIT", "REFERENCE_INVALID", "COMPOSITION_CYCLE", "CONTENT_INVALID", "CONTENT_INVALID", "CONTENT_INVALID"
    ])
    expect(events).toEqual([])
    const result = yield* run()
    expect(result.root.key).toEqual(key("program:root"))
    expect(result.traces.map(trace => trace.path)).toEqual([["group", "leaf", "a"], ["group", "leaf", "b"], ["copy", "a"], ["copy", "b"]])
    expect(result.traces[0]?.ancestry.map(value => [value.key.atomUid, value.owner])).toEqual([
      ["program:root", owner], ["program:group", groupOwner], ["program:order", owner]
    ])
    expect(result.traces[2]?.ancestry.map(value => value.key.atomUid)).toEqual(["program:root", "program:order"])
    expect(new Set(result.traces.map(trace => trace.trace.traceSha256)).size).toBe(4)
    expect(events).toEqual(["event:a", "event:b", "event:a", "event:b"])

    const standalone = yield* run({ programUid: "program:order", maximumDepth: 0, maximumSteps: 2 })
    expect(standalone.traces.map(trace => trace.path)).toEqual([["a"], ["b"]])
    const episode = yield* run({ programUid: "program:order", maximumDepth: 0, maximumSteps: 2, inputEvent: "case:heldout" })
    expect(episode.traces.map(({ trace }) => JSON.parse(trace.event))).toEqual(["event:a", "event:b"].map(stepEvent => ({
      contract: "hswm-composed-episode-event/v1", stepEvent, inputEvent: "case:heldout"
    })))
    expect(events.slice(-2)).toEqual(episode.traces.map(({ trace }) => trace.event))
    const runtime = yield* CanonicalAtomV2DurableRuntime
    yield* reviseLeaf(runtime)
    const stale = yield* run().pipe(Effect.either)
    expect(Either.isLeft(stale) && "code" in stale.left && stale.left.code).toBe("TARGET_NOT_CURRENT")
    expect(events).toHaveLength(8)
  }).pipe(Effect.provide(layer(root)))))
}).pipe(Effect.provide(noSubprocess)))

it.effect("stops composed execution when an exact member revision changes during the first dispatch", () => withRoot(root =>
  seed.pipe(Effect.andThen(seedComposition), Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    let calls = 0
    const http: AdaptiveHttpClientShape = { postJson: () => Effect.gen(function* () {
      calls += 1
      yield* reviseLeaf(runtime).pipe(Effect.orDie)
      return response()
    }) }
    const result = yield* runComposedSemanticProgram({
      programUid: "program:root", maximumDepth: 2, maximumSteps: 4, kernels: { "kernel:fixture": cell }, http
    }).pipe(Effect.either)
    expect(Either.isLeft(result) && "code" in result.left && result.left.code).toBe("PROGRAM_NOT_CURRENT")
    expect(calls).toBe(1)
  })), Effect.provide(layer(root)))
).pipe(Effect.provide(noSubprocess)))

it.effect("retains the successful prefix and failed role after a lower member returns invalid output", () => withRoot(root =>
  seed.pipe(Effect.andThen(seedComposition), Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const before = yield* runtime.snapshot
    const paths = { a: join(root, "valid.mjs"), b: join(root, "invalid.mjs") }
    writeFileSync(paths.a, "export const valid = 1;\n", { flag: "wx", mode: 0o600 })
    writeFileSync(paths.b, "export const invalid = ;\n", { flag: "wx", mode: 0o600 })
    const nodeExits: number[] = []
    const http: AdaptiveHttpClientShape = { postJson: request => Effect.sync(() => {
      const { messages: [{ content }] } = JSON.parse(new TextDecoder().decode(request.body))
      const event = JSON.parse(content).frame.event
      expect(event).toMatch(/^event:[ab]$/)
      const path = event === "event:a" ? paths.a : paths.b
      const checked = spawnSync(process.execPath, ["--check", path], { env: {}, timeout: 3000, encoding: "utf8" })
      expect(checked.error).toBeUndefined()
      expect(checked.signal).toBeNull()
      expect(checked.status).toBe(event === "event:a" ? 0 : 1)
      nodeExits.push(checked.status!)
      return checked.status === 0 ? response() : encoder.encode(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ prediction: checked.status, uncertainty: "invalid typed response" }) } }]
      }))
    }) }
    const input = { programUid: "program:root", maximumDepth: 2, maximumSteps: 4, kernels: { "kernel:fixture": cell }, http }
    const stopped = yield* runComposedSemanticProgramWithEvidence(input).pipe(Effect.either)
    if (!Either.isLeft(stopped) || !(stopped.left instanceof ComposedSemanticProgramFailure) || !stopped.left.receipt) {
      return yield* Effect.fail("Expected a stored typed composition failure")
    }
    const { record, receipt, original } = stopped.left
    expect(nodeExits).toEqual([0, 1])
    expect(original).toMatchObject({ _tag: "LlmSemanticRuntimeError", code: "LLM_OUTPUT_INVALID" })
    expect(record).toMatchObject({ root: { key: key("program:root") }, stateRevision: before.canonical.revision, plannedLeaves: 4,
      phase: "LEAF", failedLeaf: { path: ["group","leaf","b"], target: key("relation:b"), transport: "RESPONSE_RETURNED" },
      failureCode: "LLM_OUTPUT_INVALID" })
    expect(record.completed.map(item => [item.path, item.target])).toEqual([[["group","leaf","a"], key("relation:a")]])
    expect(record.completed[0]?.ancestry.map(item => item.owner)).toEqual([owner, groupOwner, owner])
    expect(receipt.mediaType).toBe(HSWM_COMPOSED_PROGRAM_FAILURE_MEDIA_TYPE)
    yield* Effect.gen(function* () {
      const fresh = yield* CanonicalAtomV2DurableRuntime
      const stored = JSON.parse(new TextDecoder().decode(yield* fresh.readContent(receipt)))
      expect(stored).toEqual(record)
      const trace = JSON.parse(new TextDecoder().decode(yield* fresh.readContent(record.completed[0]!.traceContent)))
      expect(trace).toMatchObject({ relationKey: key("relation:a"), event: "event:a", prediction: "fixture" })
      expect((yield* fresh.snapshot).canonical).toEqual(before.canonical)
    }).pipe(Effect.provide(layer(root)))
  })), Effect.provide(layer(root)))
).pipe(Effect.provide(noSubprocess)))

it.effect("keeps the original failure and prefix when no response or failure receipt is available", () => withRoot(root =>
  seed.pipe(Effect.andThen(seedComposition), Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    let writes = 0
    const blocked = { ...runtime, stageContent: (mediaType: string, bytes: Uint8Array) => {
      if (mediaType !== HSWM_COMPOSED_PROGRAM_FAILURE_MEDIA_TYPE) return runtime.stageContent(mediaType, bytes)
      writes += 1
      return Effect.fail(new CanonicalAtomV2ContentStoreError({ operation: "PUT", reason: "IO_FAILED", detail: "fixture write refused" }))
    } }
    let calls = 0
    const http: AdaptiveHttpClientShape = { postJson: () => Effect.suspend(() => {
      calls += 1
      return calls === 1 ? Effect.succeed(response()) : Effect.fail(new AdaptiveExecutorError({ code: "HTTP_FAILED", detail: "fixture transport refused" }))
    }) }
    const input = { programUid: "program:root", maximumDepth: 2, maximumSteps: 4, kernels: { "kernel:fixture": cell }, http }
    const stopped = yield* runComposedSemanticProgramWithEvidence(input).pipe(
      Effect.provideService(CanonicalAtomV2DurableRuntime, blocked), Effect.either)
    if (!Either.isLeft(stopped) || !(stopped.left instanceof ComposedSemanticProgramFailure)) {
      return yield* Effect.fail("Missing typed failure after evidence write refusal")
    }
    expect(stopped.left.receipt).toBeNull()
    expect(stopped.left.record.failedLeaf?.transport).toBe("HANDED_TO_TRANSPORT")
    expect(stopped.left.record.completed).toHaveLength(1)
    expect(stopped.left.original).toMatchObject({ code: "LLM_OUTPUT_INVALID" })
    expect([calls,writes]).toEqual([2,1])
    calls = 0
    const legacy = yield* runComposedSemanticProgram(input).pipe(Effect.provideService(CanonicalAtomV2DurableRuntime, blocked), Effect.either)
    expect(Either.isLeft(legacy) && legacy.left).toMatchObject({ _tag: "LlmSemanticRuntimeError", code: "LLM_OUTPUT_INVALID" })
    expect([calls,writes]).toEqual([2,1])
  })), Effect.provide(layer(root)))
).pipe(Effect.provide(noSubprocess)))

it.effect("preserves all completed leaf references when the final canonical check refuses success", () => withRoot(root =>
  seed.pipe(Effect.andThen(seedComposition), Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    let calls = 0
    const http: AdaptiveHttpClientShape = { postJson: () => Effect.gen(function* () {
      calls += 1
      if (calls === 4) yield* reviseLeaf(runtime).pipe(Effect.orDie)
      return response()
    }) }
    const result = yield* runComposedSemanticProgramWithEvidence({
      programUid: "program:root", maximumDepth: 2, maximumSteps: 4, kernels: { "kernel:fixture": cell }, http
    }).pipe(Effect.either)
    if (!Either.isLeft(result) || !(result.left instanceof ComposedSemanticProgramFailure)) {
      return yield* Effect.fail("Expected final stability refusal")
    }
    expect(result.left.record).toMatchObject({ phase: "FINAL_STATE_CHECK", failedLeaf: null, failureCode: "PROGRAM_NOT_CURRENT" })
    expect(result.left.record.completed.map(item => item.path)).toEqual([["group","leaf","a"],["group","leaf","b"],["copy","a"],["copy","b"]])
    expect(result.left.receipt?.mediaType).toBe(HSWM_COMPOSED_PROGRAM_FAILURE_MEDIA_TYPE)
    expect(calls).toBe(4)
  })), Effect.provide(layer(root)))
).pipe(Effect.provide(noSubprocess)))

it.effect("marks the next leaf undispatched when an earlier response advances the graph", () => withRoot(root =>
  seed.pipe(Effect.andThen(seedComposition), Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    let calls = 0
    const http: AdaptiveHttpClientShape = { postJson: () => Effect.gen(function* () {
      calls += 1
      yield* reviseLeaf(runtime).pipe(Effect.orDie)
      return response()
    }) }
    const result = yield* runComposedSemanticProgramWithEvidence({
      programUid: "program:root", maximumDepth: 2, maximumSteps: 4, kernels: { "kernel:fixture": cell }, http
    }).pipe(Effect.either)
    if (!Either.isLeft(result) || !(result.left instanceof ComposedSemanticProgramFailure)) {
      return yield* Effect.fail("Expected a failure before the next dispatch")
    }
    expect(result.left.record).toMatchObject({ phase: "LEAF", failureCode: "PROGRAM_NOT_CURRENT",
      failedLeaf: { path: ["group","leaf","b"], transport: "NOT_HANDED_TO_TRANSPORT" } })
    expect(result.left.record.completed.map(item => item.path)).toEqual([["group","leaf","a"]])
    expect(calls).toBe(1)
  })), Effect.provide(layer(root)))
).pipe(Effect.provide(noSubprocess)))

it.effect("requires each composed path's owner grants before an actual Node fixture dispatch", () => withRoot(root =>
  seed.pipe(Effect.andThen(seedComposition), Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const before = (yield* runtime.snapshot).canonical
    const files = { a: join(root, "valid.mjs"), b: join(root, "invalid.mjs") }
    writeFileSync(files.a, "export const valid = 5;\n", { flag: "wx", mode: 0o600 })
    writeFileSync(files.b, "export const invalid = ;\n", { flag: "wx", mode: 0o600 })
    const nodeExits: number[] = []
    const http: AdaptiveHttpClientShape = { postJson: request => Effect.sync(() => {
      const wire = JSON.parse(new TextDecoder().decode(request.body))
      expect(wire.max_tokens).toBe(64)
      const body = JSON.parse(wire.messages[0].content)
      const event = JSON.parse(body.frame.event)
      expect(event.inputEvent).toBe("approved source check")
      const path = event.stepEvent === "event:a" ? files.a : files.b
      const result = spawnSync(process.execPath, ["--check", path], { env: {}, timeout: 3000, encoding: "utf8" })
      expect(result.error).toBeUndefined()
      expect(result.signal).toBeNull()
      expect(result.status).toBe(event.stepEvent === "event:a" ? 0 : 1)
      nodeExits.push(result.status!)
      return encoder.encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        prediction: result.status === 0 ? "valid" : "invalid", uncertainty: "local Node fixture"
      }) } }] }))
    }) }
    const input = { programUid: "program:root", maximumDepth: 2, maximumSteps: 4, inputEvent: "approved source check",
      kernels: { "kernel:fixture": cell }, http }
    const planned = yield* describeComposedSemanticProgramScope(input)
    expect(nodeExits).toEqual([])
    expect(planned.scope.leaves.map(item => [item.path,item.owners])).toEqual([
      [["group","leaf","a"],[owner,groupOwner]], [["group","leaf","b"],[owner,groupOwner]],
      [["copy","a"],[owner]], [["copy","b"],[owner]]
    ])
    const grants = planned.scope.leaves.flatMap(leaf => leaf.owners.map(owner => ({
      owner, path: leaf.path, maximumOutputTokens: leaf.requestedOutputTokens
    })))
    const authorization = { scopeSha256: planned.scopeSha256, grants }
    const withoutGroup = { ...authorization, grants: grants.filter(grant => grant.owner !== groupOwner) }
    const movedGrant = { ...authorization, grants: grants.map(grant =>
      grant.owner === groupOwner && grant.path.at(-1) === "a" ? { ...grant, path: ["copy","a"] } : grant) }
    const lowerBudget = { ...authorization, grants: grants.map(grant =>
      grant.path[0] === "copy" && grant.path[1] === "b" ? { ...grant, maximumOutputTokens: 63 } : grant) }
    const extraGrant = { ...authorization, grants: [...grants, { owner: groupOwner, path: ["copy","b"], maximumOutputTokens: 64 }] }
    const duplicateGrant = { ...authorization, grants: [...grants, grants[0]!] }
    const denied = [
      yield* runScopedComposedSemanticProgram({ ...input, authorization: withoutGroup }).pipe(Effect.either),
      yield* runScopedComposedSemanticProgram({ ...input, authorization: movedGrant }).pipe(Effect.either),
      yield* runScopedComposedSemanticProgram({ ...input, authorization: lowerBudget }).pipe(Effect.either),
      yield* runScopedComposedSemanticProgram({ ...input, authorization: extraGrant }).pipe(Effect.either),
      yield* runScopedComposedSemanticProgram({ ...input, authorization: duplicateGrant }).pipe(Effect.either),
      yield* runScopedComposedSemanticProgram({ ...input, authorization, inputEvent: "other source check" }).pipe(Effect.either),
      yield* runScopedComposedSemanticProgram({ ...input, authorization, kernels: {
        "kernel:fixture": { ...cell, model: "different registered model" }
      } }).pipe(Effect.either)
    ]
    expect(denied.map(result => Either.isLeft(result) && "code" in result.left ? result.left.code : null))
      .toEqual(Array(7).fill("COMPOSITION_SCOPE_DENIED"))
    expect(nodeExits).toEqual([])
    const pending = runScopedComposedSemanticProgram({ ...input, authorization })
    const intact = { ...authorization, grants: [...grants] }
    grants.pop()
    const completed = yield* pending
    expect(nodeExits).toEqual([0,1,0,1])
    expect(completed.traces.map(row => [row.path,row.trace.prediction])).toEqual([
      [["group","leaf","a"],"valid"], [["group","leaf","b"],"invalid"], [["copy","a"],"valid"], [["copy","b"],"invalid"]
    ])
    expect((yield* runtime.snapshot).canonical).toEqual(before)
    const newObservation = atom("other:observation", "semantic_participant",
      yield* runtime.stageContent("text/plain", encoder.encode("independent snapshot advance")), [], 0, true)
    yield* submit(runtime, [newObservation], "advance:scope-snapshot")
    const stale = yield* runScopedComposedSemanticProgram({ ...input, authorization: intact }).pipe(Effect.either)
    expect(Either.isLeft(stale) && "code" in stale.left && stale.left.code).toBe("COMPOSITION_SCOPE_DENIED")
    expect(nodeExits).toEqual([0,1,0,1])
  })), Effect.provide(layer(root)))
).pipe(Effect.provide(noSubprocess)))

it.effect("stops at transport handoff when an intermediate owner revokes a running composed scope", () => withRoot(root =>
  seed.pipe(Effect.andThen(seedComposition), Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const before = (yield* runtime.snapshot).canonical
    const file = join(root, "authorized-first-leaf.mjs")
    writeFileSync(file, "export const checked = 7;\n", { flag: "wx", mode: 0o600 })
    const checkedPaths: string[][] = []
    const nodeExits: number[] = []
    const revoked = new Set<string>()
    const http: AdaptiveHttpClientShape = { postJson: () => Effect.sync(() => {
      const result = spawnSync(process.execPath, ["--check", file], { env: {}, timeout: 3000, encoding: "utf8" })
      expect(result.error).toBeUndefined()
      expect(result.signal).toBeNull()
      expect(result.status).toBe(0)
      nodeExits.push(result.status!)
      revoked.add(groupOwner)
      return response()
    }) }
    const input = { programUid: "program:root", maximumDepth: 2, maximumSteps: 4,
      kernels: { "kernel:fixture": cell }, http }
    const planned = yield* describeComposedSemanticProgramScope(input)
    const authorization = { scopeSha256: planned.scopeSha256,
      grants: planned.scope.leaves.flatMap(leaf => leaf.owners.map(owner => ({
        owner, path: leaf.path, maximumOutputTokens: leaf.requestedOutputTokens
      }))) }
    const stopped = yield* runScopedComposedSemanticProgram({
      ...input, authorization,
      revalidateLeaf: ({ scopeSha256, leaf }) => Effect.sync(() => {
        expect(scopeSha256).toBe(planned.scopeSha256)
        checkedPaths.push([...leaf.path])
        return leaf.owners.every(owner => !revoked.has(owner))
      })
    }).pipe(Effect.either)
    if (!Either.isLeft(stopped) || !(stopped.left instanceof ComposedSemanticProgramFailure) || !stopped.left.receipt) {
      return yield* Effect.fail("Expected a persisted permission refusal")
    }
    expect(stopped.left.original).toMatchObject({ code: "COMPOSITION_SCOPE_DENIED" })
    expect(stopped.left.record.failedLeaf).toMatchObject({ path: ["group","leaf","b"], transport: "NOT_HANDED_TO_TRANSPORT" })
    expect(stopped.left.record.completed.map(item => item.path)).toEqual([["group","leaf","a"]])
    expect(checkedPaths).toEqual([["group","leaf","a"],["group","leaf","b"]])
    expect(nodeExits).toEqual([0])
    const { receipt, record } = stopped.left
    yield* Effect.gen(function* () {
      const reopened = yield* CanonicalAtomV2DurableRuntime
      expect(JSON.parse(new TextDecoder().decode(yield* reopened.readContent(receipt)))).toEqual(record)
      const prefix = JSON.parse(new TextDecoder().decode(yield* reopened.readContent(record.completed[0]!.traceContent)))
      expect(prefix).toMatchObject({ relationKey: key("relation:a"), prediction: "fixture" })
      expect((yield* reopened.snapshot).canonical).toEqual(before)
    }).pipe(Effect.provide(layer(root)))

    const unavailable = yield* runScopedComposedSemanticProgram({
      ...input, authorization, revalidateLeaf: () => Effect.fail("fixture host permission read unavailable")
    }).pipe(Effect.either)
    if (!Either.isLeft(unavailable) || !(unavailable.left instanceof ComposedSemanticProgramFailure)) {
      return yield* Effect.fail("Unknown permission must stop before handoff")
    }
    expect(unavailable.left.record).toMatchObject({ failureCode: "COMPOSITION_SCOPE_DENIED", completed: [],
      failedLeaf: { path: ["group","leaf","a"], transport: "NOT_HANDED_TO_TRANSPORT" } })
    expect(nodeExits).toEqual([0])
  })), Effect.provide(layer(root)))
).pipe(Effect.provide(noSubprocess)))

it.effect("rechecks the canonical snapshot after an asynchronous leaf approval", () => withRoot(root =>
  seed.pipe(Effect.andThen(seedComposition), Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    let calls = 0
    const http: AdaptiveHttpClientShape = { postJson: () => Effect.sync(() => { calls += 1; return response() }) }
    const input = { programUid: "program:root", maximumDepth: 2, maximumSteps: 4,
      kernels: { "kernel:fixture": cell }, http }
    const planned = yield* describeComposedSemanticProgramScope(input)
    const authorization = { scopeSha256: planned.scopeSha256,
      grants: planned.scope.leaves.flatMap(leaf => leaf.owners.map(owner => ({
        owner, path: leaf.path, maximumOutputTokens: leaf.requestedOutputTokens
      }))) }
    const stopped = yield* runScopedComposedSemanticProgram({
      ...input, authorization, revalidateLeaf: () => Effect.gen(function* () {
        yield* reviseLeaf(runtime)
        return true
      })
    }).pipe(Effect.either)
    if (!Either.isLeft(stopped) || !(stopped.left instanceof ComposedSemanticProgramFailure)) {
      return yield* Effect.fail("Expected the state recheck to stop the first leaf")
    }
    expect(stopped.left.record).toMatchObject({ failureCode: "PROGRAM_NOT_CURRENT", completed: [],
      failedLeaf: { path: ["group","leaf","a"], transport: "NOT_HANDED_TO_TRANSPORT" } })
    expect(calls).toBe(0)
  })), Effect.provide(layer(root)))
).pipe(Effect.provide(noSubprocess)))

it.effect("continues only the untouched suffix after reopening and admits one concurrent claimant", () => withRoot(root =>
  seed.pipe(Effect.andThen(seedComposition), Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const before = (yield* runtime.snapshot).canonical
    const files = { a: join(root, "before.mjs"), b: join(root, "remaining.mjs") }
    writeFileSync(files.a, "export const first = 9;\n", { flag: "wx", mode: 0o600 })
    writeFileSync(files.b, "export const later = ;\n", { flag: "wx", mode: 0o600 })
    const deliveries: Array<[string, number]> = []
    const authorizedPaths: string[][] = []
    let restored = false
    const http: AdaptiveHttpClientShape = { postJson: request => Effect.sync(() => {
      const { messages: [{ content }] } = JSON.parse(new TextDecoder().decode(request.body))
      const event = JSON.parse(content).frame.event
      expect(event).toMatch(/^event:[ab]$/)
      const result = spawnSync(process.execPath, ["--check", event === "event:a" ? files.a : files.b],
        { env: {}, timeout: 3000, encoding: "utf8" })
      expect(result.error).toBeUndefined()
      expect(result.signal).toBeNull()
      expect(result.status).toBe(event === "event:a" ? 0 : 1)
      deliveries.push([event, result.status!])
      return encoder.encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        prediction: result.status === 0 ? "valid" : "invalid", uncertainty: "local Node fixture"
      }) } }] }))
    }) }
    const input = { programUid: "program:root", maximumDepth: 2, maximumSteps: 4, kernels: { "kernel:fixture": cell }, http }
    const planned = yield* describeComposedSemanticProgramScope(input)
    const authorization = { scopeSha256: planned.scopeSha256,
      grants: planned.scope.leaves.flatMap(leaf => leaf.owners.map(owner => ({
        owner, path: leaf.path, maximumOutputTokens: leaf.requestedOutputTokens
      }))) }
    const scoped = { ...input, authorization, revalidateLeaf: ({ leaf }: { leaf: { path: readonly string[] } }) => Effect.sync(() => {
      const allowed = restored || leaf.path.at(-1) === "a"
      if (allowed) authorizedPaths.push([...leaf.path])
      return allowed
    }) }
    const stopped = yield* runScopedComposedSemanticProgram(scoped).pipe(Effect.either)
    if (!Either.isLeft(stopped) || !(stopped.left instanceof ComposedSemanticProgramFailure) || !stopped.left.receipt) {
      return yield* Effect.fail("Expected an eligible pre-handoff receipt")
    }
    const { receipt, record } = stopped.left
    expect(record.scopeSha256).toBe(planned.scopeSha256)
    expect(record.failedLeaf?.transport).toBe("NOT_HANDED_TO_TRANSPORT")
    expect(deliveries).toEqual([["event:a",0]])
    const claimsDirectory = join(root, "continuation-claims")
    mkdirSync(claimsDirectory, { mode: 0o700 })
    const claimFile = yield* makeFileComposedContinuationClaim(claimsDirectory).pipe(Effect.provide(NodePosixFileSystemLive))
    let claims = 0, granted = 0
    const claimContinuation: ComposedContinuationClaim = ({ scopeSha256, receipt: presented }) => Effect.gen(function* () {
      claims += 1
      expect(scopeSha256).toBe(planned.scopeSha256)
      expect(presented).toEqual(receipt)
      const accepted = yield* claimFile({ scopeSha256, receipt: presented })
      if (accepted) granted += 1
      return accepted
    })
    const unknown = yield* runScopedComposedSemanticProgram({ ...input, authorization, http: {
      postJson: () => Effect.fail(new AdaptiveExecutorError({ code: "HTTP_FAILED", detail: "fixture delivery unknown" }))
    } }).pipe(Effect.either)
    if (!Either.isLeft(unknown) || !(unknown.left instanceof ComposedSemanticProgramFailure) || !unknown.left.receipt) {
      return yield* Effect.fail("Expected an unknown delivery receipt")
    }
    expect(unknown.left.record.failedLeaf?.transport).toBe("HANDED_TO_TRANSPORT")
    const rejected = yield* continueScopedComposedSemanticProgram({
      ...scoped, priorFailureReceipt: unknown.left.receipt, claimContinuation
    }).pipe(Effect.either)
    expect(Either.isLeft(rejected) && "code" in rejected.left && rejected.left.code).toBe("COMPOSITION_CONTINUATION_REFUSED")
    const wrong = yield* runtime.stageContent(receipt.mediaType, encoder.encode(JSON.stringify({
      ...record, completed: [{ ...record.completed[0], path: ["copy","a"] }]
    })))
    const tampered = yield* continueScopedComposedSemanticProgram({
      ...scoped, priorFailureReceipt: wrong, claimContinuation
    }).pipe(Effect.either)
    expect(Either.isLeft(tampered) && "code" in tampered.left && tampered.left.code).toBe("COMPOSITION_CONTINUATION_REFUSED")
    const prefix = record.completed[0]!
    const priorTrace = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(prefix.traceContent)))
    const corruptTrace = yield* runtime.stageContent(prefix.traceContent.mediaType,
      encoder.encode(JSON.stringify({ ...priorTrace, prediction: "changed result" })))
    const wrongTrace = yield* runtime.stageContent(receipt.mediaType, encoder.encode(JSON.stringify({
      ...record, completed: [{ ...prefix, traceContent: corruptTrace }]
    })))
    const changed = yield* continueScopedComposedSemanticProgram({
      ...scoped, priorFailureReceipt: wrongTrace, claimContinuation
    }).pipe(Effect.either)
    expect(Either.isLeft(changed) && "code" in changed.left && changed.left.code).toBe("COMPOSITION_CONTINUATION_REFUSED")
    expect([claims, granted, deliveries.length]).toEqual([0,0,1])
    restored = true
    const resume = () => continueScopedComposedSemanticProgram({ ...scoped, priorFailureReceipt: receipt, claimContinuation }).pipe(Effect.either)
    const outcomes = yield* Effect.all([resume(), resume()], { concurrency: 2 }).pipe(Effect.provide(layer(root)))
    const succeeded = outcomes.filter(Either.isRight), refused = outcomes.filter(Either.isLeft)
    expect([succeeded.length, refused.length, claims, granted]).toEqual([1,1,2,1])
    expect(JSON.parse(readFileSync(join(claimsDirectory, receipt.sha256 + ".json"), "utf8")))
      .toEqual({ contract: "hswm-composed-continuation-claim/v1", scopeSha256: planned.scopeSha256, receipt })
    expect(refused[0]?.left).toMatchObject({ code: "COMPOSITION_CONTINUATION_REFUSED" })
    const result = succeeded[0]!.right
    expect(result.continuedFrom).toBe(receipt.sha256)
    expect(result.traces[0]?.trace.traceContent).toEqual(record.completed[0]?.traceContent)
    expect(result.traces.map(row => row.path)).toEqual([["group","leaf","a"],["group","leaf","b"],["copy","a"],["copy","b"]])
    expect(deliveries).toEqual([["event:a",0],["event:b",1],["event:a",0],["event:b",1]])
    expect(authorizedPaths).toEqual([["group","leaf","a"],["group","leaf","b"],["copy","a"],["copy","b"]])
    expect((yield* runtime.snapshot).canonical).toEqual(before)
  })), Effect.provide(layer(root)))
).pipe(Effect.provide(noSubprocess)))

it.effect("refuses a claim after replacement of the bound private directory", () => withRoot(root =>
  Effect.gen(function* () {
    const directory = join(root, "continuation-claims")
    mkdirSync(directory, { mode: 0o700 })
    const claim = yield* makeFileComposedContinuationClaim(directory)
    const original = join(root, "original-claims")
    renameSync(directory, original)
    mkdirSync(directory, { mode: 0o700 })
    const receipt = { sha256: "a".repeat(64), mediaType: HSWM_COMPOSED_PROGRAM_FAILURE_MEDIA_TYPE, byteLength: 1 }
    const denied = yield* Effect.either(claim({ receipt, scopeSha256: "b".repeat(64) }))
    expect(Either.isLeft(denied) && denied.left).toMatchObject({ code: "COMPOSITION_CONTINUATION_REFUSED" })
    expect(() => readFileSync(join(directory, receipt.sha256 + ".json"))).toThrow(/ENOENT/)
  }).pipe(Effect.provide(NodePosixFileSystemLive))
))

it.effect("carries the verified input and output token reservation across continuation", () => withRoot(root =>
  seed.pipe(Effect.andThen(seedComposition), Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const files = { a: join(root, "budget-a.mjs"), b: join(root, "budget-b.mjs") }
    writeFileSync(files.a, "export const witness = 5;\n", { flag: "wx", mode: 0o600 })
    writeFileSync(files.b, "export const witness = ;\n", { flag: "wx", mode: 0o600 })
    const eventOf = (wire: Uint8Array) => {
      const parsed = JSON.parse(new TextDecoder().decode(wire))
      expect(parsed.max_tokens).toBe(64)
      return JSON.parse(parsed.messages[0].content).frame.event
    }
    const delivered: Array<[string,number]> = []
    const http: AdaptiveHttpClientShape = { postJson: request => Effect.sync(() => {
      const event = eventOf(request.body)
      const checked = spawnSync(process.execPath, ["--check", event === "event:a" ? files.a : files.b],
        { env: {}, timeout: 3000, encoding: "utf8" })
      expect(checked.error).toBeUndefined()
      expect(checked.signal).toBeNull()
      expect(checked.status).toBe(event === "event:a" ? 0 : 1)
      delivered.push([event,checked.status!])
      return response()
    }) }
    const input = { programUid: "program:root", maximumDepth: 2, maximumSteps: 4,
      kernels: { "kernel:fixture": cell }, http }
    const scope = yield* describeComposedSemanticProgramScope(input)
    const authorization = { scopeSha256: scope.scopeSha256,
      grants: scope.scope.leaves.flatMap(leaf => leaf.owners.map(owner => ({
        owner, path: leaf.path, maximumOutputTokens: leaf.requestedOutputTokens
      }))) }
    const tokenBudget = { maximumTokens: 158, meterId: "fixture-role-token-count/v1",
      countInputTokens: (wire: Uint8Array) => Effect.sync(() => eventOf(wire) === "event:a" ? 12 : 18) }
    const stopped = yield* runScopedComposedSemanticProgram({
      ...input, authorization, tokenBudget, revalidateLeaf: ({ leaf }) => Effect.succeed(leaf.path.at(-1) === "a")
    }).pipe(Effect.either)
    if (!Either.isLeft(stopped) || !(stopped.left instanceof ComposedSemanticProgramFailure) || !stopped.left.receipt ||
        !stopped.left.record.tokenBudget) return yield* Effect.fail("Missing metered prefix")
    const { receipt, record } = stopped.left
    const prior = record.tokenBudget!
    expect(prior.reservedTokens).toBe(76)
    expect(prior.reservations.map(r => r.inputTokens)).toEqual([12])
    const priorWire = yield* runtime.readContent(prior.reservations[0]!.wireContent)
    expect(eventOf(priorWire)).toBe("event:a")
    let claims = 0
    const claimContinuation: ComposedContinuationClaim = ({ receipt }) => Effect.try(() => {
      writeFileSync(join(root, "budget-claim-" + receipt.sha256), "claimed\n", { flag: "wx", mode: 0o600, flush: true })
      const parent = openSync(root, "r")
      try { fsyncSync(parent) } finally { closeSync(parent) }
      claims += 1
      return true
    })
    const continuation = { ...input, authorization, priorFailureReceipt: receipt, claimContinuation }
    const omitted = yield* continueScopedComposedSemanticProgram(continuation).pipe(Effect.either)
    expect(Either.isLeft(omitted) && "code" in omitted.left && omitted.left.code).toBe("COMPOSITION_CONTINUATION_REFUSED")
    const altered = yield* runtime.stageContent(receipt.mediaType, encoder.encode(JSON.stringify({
      ...record, tokenBudget: { ...prior, reservedTokens: 65, reservations: [{ ...prior.reservations[0], inputTokens: 1 }] }
    })))
    const refused = yield* continueScopedComposedSemanticProgram({
      ...continuation, priorFailureReceipt: altered, tokenBudget
    }).pipe(Effect.either)
    expect(Either.isLeft(refused) && "code" in refused.left && refused.left.code).toBe("COMPOSITION_CONTINUATION_REFUSED")
    const wrongWire = yield* runtime.stageContent(prior.reservations[0]!.wireContent.mediaType, encoder.encode(JSON.stringify({
      ...JSON.parse(new TextDecoder().decode(priorWire)), model: "different fixture model"
    })))
    const unrelatedBody = yield* runtime.stageContent(receipt.mediaType, encoder.encode(JSON.stringify({
      ...record, tokenBudget: { ...prior, reservations: [{ ...prior.reservations[0], wireContent: wrongWire }] }
    })))
    const wrongTrace = yield* continueScopedComposedSemanticProgram({
      ...continuation, priorFailureReceipt: unrelatedBody, tokenBudget
    }).pipe(Effect.either)
    expect(Either.isLeft(wrongTrace) && "code" in wrongTrace.left && wrongTrace.left.code).toBe("COMPOSITION_CONTINUATION_REFUSED")
    expect(claims).toBe(0)
    const resumed = yield* continueScopedComposedSemanticProgram({ ...continuation, tokenBudget })
      .pipe(Effect.provide(layer(root)), Effect.either)
    if (!Either.isLeft(resumed) || !(resumed.left instanceof ComposedSemanticProgramFailure)) {
      return yield* Effect.fail("Expected the cumulative cap to stop the next leaf")
    }
    expect(resumed.left.record).toMatchObject({ continuedFrom: receipt.sha256, failureCode: "COMPOSITION_TOKEN_BUDGET_DENIED",
      failedLeaf: { path: ["copy","a"], transport: "NOT_HANDED_TO_TRANSPORT" },
      tokenBudget: { maximumTokens: 158, reservedTokens: 158 } })
    expect(resumed.left.record.completed.map(leaf => leaf.path)).toEqual([["group","leaf","a"],["group","leaf","b"]])
    expect(resumed.left.record.tokenBudget?.reservations.map(r => r.inputTokens)).toEqual([12,18])
    expect(claims).toBe(1)
    expect(delivered).toEqual([["event:a",0],["event:b",1]])
    const complete = yield* runScopedComposedSemanticProgram({ ...input, authorization, tokenBudget: { ...tokenBudget, maximumTokens: 316 } })
    expect(complete.tokenBudget).toMatchObject({ maximumTokens: 316, reservedTokens: 316 })
    expect(complete.tokenBudget?.reservations.map(r => r.inputTokens)).toEqual([12,18,12,18])
    const unavailable = yield* runScopedComposedSemanticProgram({ ...input, authorization, tokenBudget: {
      ...tokenBudget, countInputTokens: () => Effect.fail("fixture meter unavailable")
    } }).pipe(Effect.either)
    if (!Either.isLeft(unavailable) || !(unavailable.left instanceof ComposedSemanticProgramFailure)) {
      return yield* Effect.fail("Expected the unavailable meter to stop before transport")
    }
    expect(unavailable.left.record).toMatchObject({ failureCode: "COMPOSITION_TOKEN_BUDGET_DENIED",
      failedLeaf: { transport: "NOT_HANDED_TO_TRANSPORT" }, tokenBudget: { reservedTokens: 0, reservations: [] } })
    expect(delivered).toHaveLength(6)
  })), Effect.provide(layer(root)))
).pipe(Effect.provide(noSubprocess)))

const composedLeanBinary = resolve(import.meta.dirname, "../../formal/.lake/build/bin/HSWMComposedSemanticExecution")
const rawComposedWitness = (runtime: CanonicalAtomV2DurableRuntime["Type"],
  result: Pick<ComposedSemanticProgramExecution, "root" | "traces">,
  postedBodies: ReadonlyArray<Uint8Array>, inputEvent?: string) => Effect.gen(function* () {
  const { canonical } = yield* runtime.snapshot
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
  const descriptorKey = ({ mediaType, sha256, byteLength }: CanonicalAtomV2["content"]) =>
    JSON.stringify([mediaType, sha256, byteLength])
  const descriptors = new Map(canonical.atoms.map(atom => [descriptorKey(atom.content), atom.content]))
  const read = (descriptor: CanonicalAtomV2["content"]) => runtime.readContent(descriptor).pipe(
    Effect.map(bytes => ({ descriptor, body: decoder.decode(bytes) })))
  const graphObjects = yield* Effect.forEach([...descriptors.values()], read)
  const objects = new Map(graphObjects.map(object => [descriptorKey(object.descriptor), object]))
  const targets = new Set(result.traces.map(leaf => canonicalAtomV2KeyId(leaf.target)))
  for (const atom of canonical.atoms) {
    if (!targets.has(canonicalAtomV2KeyId(atom.key))) continue
    const { body } = objects.get(descriptorKey(atom.content))!
    const semantic = JSON.parse(body.replace(/^\uFEFF/, "")) as SemanticRelationContent
    for (const content of [semantic.trace, semantic.outcome]) {
      if (content === null) continue
      const { mediaType, sha256, byteLength } = content
      const id = descriptorKey(content)
      if (!objects.has(id)) objects.set(id, yield* read({ mediaType, sha256, byteLength }))
    }
  }
  expect(postedBodies).toHaveLength(result.traces.length)
  const observed = yield* Effect.forEach(result.traces, (leaf, index) => Effect.gen(function* () {
    const storedTrace = decoder.decode(yield* runtime.readContent(leaf.trace.traceContent))
    const trace = JSON.parse(storedTrace) as { request: CanonicalAtomV2["content"]; response: CanonicalAtomV2["content"] }
    return {
      path: leaf.path, ancestry: leaf.ancestry.map(({ key, owner, content }) => ({ key, owner, contentSha256: content.sha256 })),
      posted: decoder.decode(postedBodies[index]!), storedRequest: decoder.decode(yield* runtime.readContent(trace.request)), storedTrace,
      storedResponse: decoder.decode(yield* runtime.readContent(trace.response))
    }
  }))
  const schemaSource = yield* read(runtime.schemaContent.content)
  return { contract: "hswm-composed-semantic-raw-witness/v2", root: result.root.key,
    graph: JSON.stringify(canonical), schema: schemaSource, objects: [...objects.values()], observed,
    ...(inputEvent === undefined ? {} : { inputEvent }) }
})
type RawComposedWitness = Effect.Effect.Success<ReturnType<typeof rawComposedWitness>>
type RawComposedObservation = RawComposedWitness["observed"][number]

const utf8Text = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)

const journalCommitSource = (receipt: CanonicalAtomV2DurableReceipt) => Effect.gen(function* () {
  const bytes = yield* canonicalAtomV2StateJournalRecordBytes(receipt.commit)
  expect(bytes.byteLength).toBe(receipt.record.byteLength)
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(receipt.record.sha256)
  return { descriptor: receipt.record, body: utf8Text(bytes) }
})

const journalComposedWitness = (runtime: CanonicalAtomV2DurableRuntime["Type"], raw: RawComposedWitness,
  expectedHead: CanonicalAtomV2StateJournalRecordDescriptor) => Effect.gen(function* () {
  const snapshot = yield* runtime.snapshot
  expect(snapshot.journalHead).toEqual(expectedHead)
  expect(JSON.parse(raw.graph)).toEqual(snapshot.canonical)
  const history = yield* runtime.history
  const matching = history.find(receipt => receipt.record.sha256 === expectedHead.sha256)
  if (matching === undefined) return yield* Effect.fail("Expected the exact committed head after reopening")
  expect(matching.record).toEqual(expectedHead)
  const graph = yield* canonicalAtomV2StateCommitmentBytes(snapshot.canonical)
  expect(createHash("sha256").update(graph).digest("hex")).toBe(matching.commit.resultingStateSha256)
  return { ...raw, contract: "hswm-composed-semantic-raw-witness/v3", graph: utf8Text(graph),
    journalHead: yield* journalCommitSource(matching) }
})
type JournalComposedWitness = Effect.Effect.Success<ReturnType<typeof journalComposedWitness>>

const replayComposedWitness = (root: string, runtime: CanonicalAtomV2DurableRuntime["Type"],
  journal: JournalComposedWitness) => Effect.gen(function* () {
  const store = makeCanonicalAtomV2StateJournalReadOnlyFileStoreLayer(root, runtime.journalLineageId,
    runtime.schemaContent.content.sha256)
  const entries = yield* CanonicalAtomV2StateJournalStore.pipe(Effect.flatMap(service => service.recover), Effect.provide(store))
  const records = entries.map(entry => ({ descriptor: entry.descriptor, body: utf8Text(entry.bytes) }))
  expect(records.at(-1)).toEqual(journal.journalHead)
  const descriptors = new Map<string, CanonicalAtomV2["content"]>()
  for (const entry of entries) {
    const record = yield* decodeCanonicalAtomV2StateJournalRecordBytes(entry.bytes)
    if (record._tag !== "CanonicalAtomV2StateJournalCommit") continue
    for (const binding of record.writeBindings) descriptors.set(binding.envelope.sha256, binding.envelope)
  }
  const envelopes = yield* Effect.forEach([...descriptors.values()], descriptor => runtime.readContent(descriptor).pipe(
    Effect.map(bytes => ({ descriptor, body: utf8Text(bytes) }))))
  return { ...journal, contract: "hswm-composed-semantic-raw-witness/v4", journalReplay: { records, envelopes } }
})

type ReplayComposedWitness = Effect.Effect.Success<ReturnType<typeof replayComposedWitness>>

const grantEvidenceFor = (replay: ReplayComposedWitness, configuredGrants: ReadonlyArray<CanonicalAtomV2ContentAuthorizationGrant>) => ({
  contract: "hswm-composed-reference-grant-evidence/v1",
  schemaContentSha256: replay.schema.descriptor.sha256,
  journalLineageId: (JSON.parse(replay.journalHead.body) as CanonicalAtomV2StateJournalCommit).journalLineageId,
  headSha256: replay.journalHead.descriptor.sha256,
  transitions: replay.journalReplay.records.slice(1).map(source => ({
    recordSha256: source.descriptor.sha256, grants: configuredGrants
  }))
})

type GrantEvidence = ReturnType<typeof grantEvidenceFor>
const grantWitnessFor = (replay: ReplayComposedWitness, evidence: GrantEvidence) => {
  const body = JSON.stringify(evidence)
  return { witness: { ...replay, contract: "hswm-composed-semantic-raw-witness/v5", grantEvidence: body },
    digest: createHash("sha256").update(body).digest("hex") }
}

type CapturedTransport = {
  readonly received: readonly string[]
  readonly scopeBody: string
  readonly authorization: ComposedSemanticProgramAuthorization
}

type NodeComparison = {
  readonly path: readonly string[]
  readonly traceSha256: string
  readonly sourceSha256: string
  readonly outcomeSha256: string
  readonly prediction: string
  readonly observed: string
  readonly agrees: boolean
}

const transportHash = (body: string) => createHash("sha256").update(body).digest("hex")

const transportWitnessFor = (runtime: CanonicalAtomV2DurableRuntime["Type"], raw: RawComposedWitness,
  executed: Pick<ComposedSemanticProgramExecution, "traces">, authorized: ReturnType<typeof grantWitnessFor>,
  capture: CapturedTransport, kernel: LlmSemanticCell,
  observation: { sourceSha256: string; exitCode: number; outcome: SemanticOutcome; leafIndex: number }) => Effect.gen(function* () {
  const observedOutcome = { descriptor: observation.outcome.outcomeContent,
    body: utf8Text(yield* runtime.readContent(observation.outcome.outcomeContent)) }
  expect(capture.received).toHaveLength(raw.observed.length)
  const source = {
    contract: "hswm-composed-transport-evidence/v1",
    headSha256: authorized.witness.journalHead.descriptor.sha256,
    grantEvidenceSha256: authorized.digest, scopeBody: capture.scopeBody, authorization: capture.authorization,
    kernels: { "kernel:fixture": JSON.stringify(kernel) },
    leaves: raw.observed.map((item, index) => ({
      path: item.path, executionId: executed.traces[index]!.trace.executionId,
      wireRequestSha256: transportHash(item.posted), wireResponseSha256: transportHash(capture.received[index]!),
      traceSha256: executed.traces[index]!.trace.traceSha256
    })),
    nodeObservation: { path: raw.observed[observation.leafIndex]!.path, sourceSha256: observation.sourceSha256,
      exitCode: observation.exitCode, outcomeSha256: observation.outcome.outcomeContent.sha256 }
  }
  const transportResponses = raw.observed.map((item, index) => ({
    received: capture.received[index]!, storedResponse: item.storedResponse
  }))
  return { source, witnessed: { ...authorized.witness, contract: "hswm-composed-semantic-raw-witness/v6",
    transportEvidence: JSON.stringify(source), transportResponses, observedOutcome } }
})

const referenceGrantInput = (replay: ReplayComposedWitness, index: number) => {
  const commit = JSON.parse(replay.journalReplay.records[index + 1]!.body) as CanonicalAtomV2StateJournalCommit
  const envelopes = new Map(replay.journalReplay.envelopes.map(envelope => [envelope.descriptor.sha256, envelope.body]))
  const writes = commit.writeBindings.map(binding => JSON.parse(envelopes.get(binding.envelope.sha256)!) as CanonicalAtomV2)
  const { authorizationRef, schemaVersion, scope } = commit.receipt
  return { schemaContentSha256: commit.schema.content.sha256, command: { authorizationRef, schemaVersion, scope, writes } }
}

type TransitionCounterexample = {
  readonly name: string
  readonly atom?: CanonicalAtomV2
  readonly receipt?: (value: CanonicalAtomV2StateJournalCommit["receipt"], revision: number) =>
    CanonicalAtomV2StateJournalCommit["receipt"]
  readonly nativeCode: string
  readonly leanDetail: string
}

// Rebuild the commitments around an invalid transition without writing to the store.
const rewriteReplay = (replay: ReplayComposedWitness, counterexample: TransitionCounterexample) => Effect.gen(function* () {
  const records = [replay.journalReplay.records[0]!]
  const envelopes = new Map(replay.journalReplay.envelopes.map(item => [item.descriptor.sha256, item]))
  const genesis = yield* decodeCanonicalAtomV2StateJournalRecordBytes(encoder.encode(records[0]!.body))
  let state = initialCanonicalAtomV2State(schemaVersion)
  let nativeFailure: string | undefined
  const alternate = counterexample.atom
  const alternateKey = alternate && canonicalAtomV2KeyId(alternate.key)
  const alternateEnvelope = alternate
    ? { descriptor: yield* describeCanonicalAtomV2Envelope(alternate), body: utf8Text(yield* canonicalAtomV2EnvelopeBytes(alternate)) }
    : undefined
  if (alternateEnvelope) envelopes.set(alternateEnvelope.descriptor.sha256, alternateEnvelope)

  for (const record of replay.journalReplay.records.slice(1)) {
    const commit = JSON.parse(record.body) as CanonicalAtomV2StateJournalCommit
    const writeBindings = commit.writeBindings.map(binding => alternateEnvelope && canonicalAtomV2KeyId(binding.key) === alternateKey
      ? { ...binding, envelope: alternateEnvelope.descriptor } : binding)
    const originalEnvelopes = writeBindings.map(binding => encoder.encode(envelopes.get(binding.envelope.sha256)!.body))
    const writes = originalEnvelopes.map(bytes => JSON.parse(utf8Text(bytes)) as CanonicalAtomV2)
    const receipt = counterexample.receipt?.(commit.receipt, commit.stateRevision) ?? commit.receipt
    const predecessor = records.at(-1)!.descriptor
    const next = { ...state, revision: state.revision + 1, bootstrapClosed: true,
      atoms: [...state.atoms, ...writes].sort((left, right) => compareCanonicalAtomV2Keys(left.key, right.key)),
      acceptedTransitionIds: [...state.acceptedTransitionIds, receipt.transitionId] }
    const previousBytes = yield* canonicalAtomV2StateCommitmentBytes(state)
    const resultingBytes = yield* canonicalAtomV2StateCommitmentBytes(next)
    const rewritten: CanonicalAtomV2StateJournalCommit = { ...commit, predecessor, receipt, writeBindings,
      previousStateSha256: createHash("sha256").update(previousBytes).digest("hex"),
      resultingStateSha256: createHash("sha256").update(resultingBytes).digest("hex") }
    if (nativeFailure === undefined) {
      const native = applyCanonicalAtomV2StateJournalCommit(schema, {
        state, descriptor: predecessor, journalLineageId: genesis.journalLineageId, schema: genesis.schema
      }, rewritten, originalEnvelopes)
      if (Either.isLeft(native)) nativeFailure = native.left.code
      else expect(native.right.state).toEqual(next)
    }
    const bytes = yield* canonicalAtomV2StateJournalRecordBytes(rewritten)
    records.push({ descriptor: { ...record.descriptor, byteLength: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex") }, body: utf8Text(bytes) })
    state = next
  }
  expect(Either.isRight(validateCanonicalAtomV2State(schema, state))).toBe(true)
  return { witness: { ...replay, graph: utf8Text(yield* canonicalAtomV2StateCommitmentBytes(state)), journalHead: records.at(-1)!,
    journalReplay: { records, envelopes: [...envelopes.values()] } }, nativeFailure }
})

const bindRequest = (observation: RawComposedObservation, storedRequest: string, frameSha256?: string) => {
  const posted = JSON.parse(observation.posted) as { messages: [{ role: string; content: string }] }
  const trace = JSON.parse(observation.storedTrace) as { request: CanonicalAtomV2["content"]; frameSha256: string }
  posted.messages[0].content = storedRequest
  const requestBytes = encoder.encode(storedRequest)
  return { ...observation, posted: JSON.stringify(posted), storedRequest,
    storedTrace: JSON.stringify({ ...trace, frameSha256: frameSha256 ?? trace.frameSha256, request: { ...trace.request,
      byteLength: requestBytes.byteLength, sha256: createHash("sha256").update(requestBytes).digest("hex") } }) }
}
const changeFrame = (observation: RawComposedObservation, update: (frame: SemanticReadFrame) => SemanticReadFrame) => {
  const request = JSON.parse(observation.storedRequest) as { frame: SemanticReadFrame }
  const { frameSha256: _previous, ...bare } = update(request.frame)
  const frameSha256 = createHash("sha256").update(JSON.stringify(bare)).digest("hex")
  request.frame = { ...bare, frameSha256 }
  return bindRequest(observation, JSON.stringify(request), frameSha256)
}
const invokeRawComposedText = (input: string, schemaSha256: string | null = schemaContent.right.binding.content.sha256,
  journalHeadSha256?: string, requireReplay = false, grantEvidenceSha256?: string, transportEvidenceSha256?: string) => {
  const args = schemaSha256 === null ? [] : ["--schema-sha256", schemaSha256]
  if (journalHeadSha256 !== undefined) args.push("--journal-head-sha256", journalHeadSha256)
  if (requireReplay) args.push("--require-replay")
  if (grantEvidenceSha256 !== undefined) args.push("--grant-evidence-sha256", grantEvidenceSha256)
  if (transportEvidenceSha256 !== undefined) args.push("--transport-evidence-sha256", transportEvidenceSha256)
  return spawnSync(composedLeanBinary, args, { input, encoding: "utf8", timeout: 5_000 })
}
const invokeRawComposed = (witness: unknown) => invokeRawComposedText(JSON.stringify(witness))
const expectRawComposedRejection = (witness: unknown) => {
  const result = invokeRawComposed(witness)
  if (result.status === 0) expect(JSON.parse(result.stdout).accepted).toBe(false)
  else expect(result.status, result.stderr).toBe(2)
}

it.effect("matches a reopened nested role and exception witness to the actual posted and stored requests", () => withRoot(root => {
  const binding = (atom: CanonicalAtomV2) => ({ key: atom.key, owner: atom.responsibilityOwner, contentSha256: atom.content.sha256 })
  const cases = Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const participant = (uid: string) => Effect.gen(function* () {
      const content = yield* runtime.stageContent("text/plain", encoder.encode(uid + " · 문맥 · 🧪\n,\"frameSha256\":\"literal\""))
      return atom(uid, "semantic_participant", content)
    })
    const shared = yield* participant("participant:repeated")
    const evidence = yield* participant("participant:evidence")
    const firstException = yield* participant("exception:one")
    const secondException = yield* participant("exception:two")
    const participants = [shared, evidence, firstException, secondException]
    const incidence = [
      ["subject", shared], ["context", shared], ["evidence", evidence],
      ["exception", firstException], ["exception", secondException]
    ] as const
    const exceptionRefs = [secondException.key.atomUid, firstException.key.atomUid]
    const relation = atom("relation:scoped", "semantic_relation", yield* runtime.stageContent(
      HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, encoder.encode(JSON.stringify({ ...relationPayload("scoped"), exceptionRefs }))),
      incidence.map(([role, target]) => ({ referenceType: semanticRole, role, target: target.key })))
    const leaf = atom("program:exact-leaf", HSWM_SEMANTIC_PROGRAM_KIND, yield* runtime.stageContent(
      HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, encoder.encode(JSON.stringify(programContent(["a"])))),
      [{ referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "a", target: relation.key }])
    const frame = {
      relationKey: relation.key, relationOwner: relation.responsibilityOwner, event: "event:a", exceptionRefs,
      roles: incidence.map(([role, target]) => ({ referenceType: semanticRole, role, ...binding(target) }))
    }
    const leafProgram = { kind: "leaf", binding: binding(leaf), steps: [{ role: "a", frame }] }
    const scope = (atom: CanonicalAtomV2, ...members: ReadonlyArray<{ role: string; child: unknown }>) =>
      ({ kind: "composed", binding: binding(atom), members })
    const inner = yield* composition(runtime, "program:exact-inner", [["leaf", leaf.key]])
    const middle = yield* composition(runtime, "program:exact-middle", [["group", inner.key]])
    const outer = yield* composition(runtime, "program:exact-outer", [["group", middle.key]])
    const top = yield* composition(runtime, "program:exact-top", [["group", outer.key], ["copy", leaf.key]])
    const program = scope(top, { role: "group", child: scope(outer, { role: "group",
      child: scope(middle, { role: "group", child: scope(inner, { role: "leaf", child: leafProgram }) }) }) },
      { role: "copy", child: leafProgram })
    const writes = [...participants, relation, leaf, inner, middle, outer, top]
    yield* submit(runtime, writes, "seed:exact-role-witness")
    const replacementText = "new participant revision"
    const replacement = atom(shared.key.atomUid, shared.kind,
      yield* runtime.stageContent("text/plain", encoder.encode(replacementText)),
      [{ referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: shared.key }], 1)
    yield* submit(runtime, [replacement], "advance:pinned-participant", [shared.key])
    return { writes, program, frame, top, shared, relation, replacement, replacementText }
  })
  return cases.pipe(Effect.provide(layer(root)), Effect.flatMap(({
    writes, program, frame: expectedFrame, top, shared, relation, replacement, replacementText
  }) =>
    Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      const snapshot = yield* runtime.snapshot
      const { canonical } = snapshot
      expect(canonical.atoms).toEqual(expect.arrayContaining([...writes, replacement]))
      expect(resolveCurrentSemanticAtom(canonical.atoms, shared.key.atomUid)).toEqual(Either.right(replacement))
      const sent: Array<{ frame: SemanticReadFrame; wireBody: Uint8Array }> = []
      const http: AdaptiveHttpClientShape = { postJson: request => Effect.sync(() => {
        const body = JSON.parse(new TextDecoder().decode(request.body)) as { messages: [{ content: string }] }
        const { frame } = JSON.parse(body.messages[0].content) as { frame: SemanticReadFrame }
        sent.push({ frame, wireBody: request.body.slice() })
        return response()
      }) }
      const input = { programUid: top.key.atomUid, maximumDepth: 4, maximumSteps: 2, kernels: { "kernel:fixture": cell }, http }
      const tooShallow = yield* runComposedSemanticProgram({ ...input, maximumDepth: 3 }).pipe(Effect.either)
      expect(Either.isLeft(tooShallow) && "code" in tooShallow.left && tooShallow.left.code).toBe("COMPOSITION_LIMIT")
      expect(sent).toHaveLength(0)
      const result = yield* runComposedSemanticProgram(input)
      expect(result.stateRevision).toBe(canonical.revision)
      expect(result.traces.map(leaf => leaf.path)).toEqual([["group", "group", "group", "leaf", "a"], ["copy", "a"]])
      expect(sent).toHaveLength(2)
      const observed = yield* Effect.forEach(result.traces, (leaf, index) => Effect.gen(function* () {
        const { frame, wireBody } = sent[index]!
        const frameContentSha256 = createHash("sha256").update(JSON.stringify(frame)).digest("hex")
        const stored = yield* readLlmSemanticTraceForFrame(runtime, leaf.trace.traceContent, {
          target: frame.relation.key, event: frame.event, frameSha256: frame.frameSha256, frameContentSha256, cell, wireBody
        })
        expect(stored).toEqual(leaf.trace)
        const projected = {
          relationKey: frame.relation.key, relationOwner: frame.relation.owner, event: frame.event,
          roles: frame.roles.map(({ referenceType, role, key, owner, contentSha256 }) => ({ referenceType, role, key, owner, contentSha256 })),
          exceptionRefs: frame.relation.semantic.exceptionRefs
        }
        expect(projected).toEqual(expectedFrame)
        return { path: leaf.path, ancestry: leaf.ancestry.map(({ key, owner, content }) => ({ key, owner, contentSha256: content.sha256 })),
          stateRevision: frame.stateRevision, frame: projected }
      }))
      expect(observed[0]?.frame.roles.slice(0, 2).map(role => role.key)).toEqual([key("participant:repeated"), key("participant:repeated")])
      expect(observed[0]?.frame.exceptionRefs).toEqual(["exception:two", "exception:one"])
      if (process.env["HSWM_RUN_SEMANTIC_LEAN"] === "1") {
        const wire = { contract: "hswm-composed-semantic-execution-witness/v1", stateRevision: canonical.revision, program, observed }
        const check = (observed: unknown) => {
          const result = spawnSync(composedLeanBinary, { input: JSON.stringify({ ...wire, observed }), encoding: "utf8", timeout: 5_000 })
          expect(result.status, result.stderr).toBe(0)
          return JSON.parse(result.stdout)
        }
        expect(check(observed)).toEqual({ contract: wire.contract, accepted: true, planned: 2, observed: 2 })
        const [deep, copy] = observed
        if (!deep || !copy) return yield* Effect.fail("Both observed occurrences are needed for the counterchecks")
        const rejected = [
          [copy, deep],
          [{ ...deep, path: copy.path }, copy],
          [{ ...deep, ancestry: deep.ancestry.slice(1) }, copy],
          [{ ...deep, stateRevision: deep.stateRevision + 1 }, copy],
          [{ ...deep, frame: { ...deep.frame, roles: [...deep.frame.roles].reverse() } }, copy],
          [{ ...deep, frame: { ...deep.frame, exceptionRefs: deep.frame.exceptionRefs.slice(1) } }, copy],
          [{ ...deep, frame: { ...deep.frame, exceptionRefs: [...deep.frame.exceptionRefs].reverse() } }, copy],
          [deep]
        ]
        for (const mutation of rejected) expect(check(mutation).accepted).toBe(false)
        const raw = yield* rawComposedWitness(runtime, result, sent.map(entry => entry.wireBody))
        const { objects } = raw
        const accepted = invokeRawComposed(raw)
        expect(accepted.status, accepted.stderr).toBe(0)
        expect(JSON.parse(accepted.stdout)).toEqual({ contract: raw.contract, accepted: true, planned: 2, observed: 2 })
        const [primary, repeated] = raw.observed
        if (!primary || !repeated) return yield* Effect.fail("Both raw transport bodies are required")

        const journal = yield* journalComposedWitness(runtime, raw, snapshot.journalHead)
        const verifyJournal = (witness: unknown, head = snapshot.journalHead.sha256,
          schema = snapshot.schema.content.sha256) => invokeRawComposedText(JSON.stringify(witness), schema, head)
        const journalVerified = verifyJournal(journal)
        expect(journalVerified.status, journalVerified.stderr).toBe(0)
        expect(JSON.parse(journalVerified.stdout)).toEqual({ contract: journal.contract, accepted: true, planned: 2, observed: 2 })
        const missingHead = invokeRawComposed(journal)
        expect(missingHead.status).toBe(2)
        expect(missingHead.stderr).toContain("requires --schema-sha256 and --journal-head-sha256")
        const downgradeJournal = verifyJournal(raw)
        expect(downgradeJournal.status).toBe(2)
        expect(downgradeJournal.stderr).toContain("expected journal-bound raw witness")

        const substituteState = { ...canonical, acceptedTransitionIds: canonical.acceptedTransitionIds.map((id, index) =>
          index === 0 ? "seed:other-admitted-transition" : id) }
        expect(Either.isRight(validateCanonicalAtomV2State(schema, substituteState))).toBe(true)
        const substituteBytes = yield* canonicalAtomV2StateCommitmentBytes(substituteState)
        const substituteGraph = utf8Text(substituteBytes)
        const schemaOnly = invokeRawComposed({ ...raw, graph: substituteGraph })
        expect(schemaOnly.status, schemaOnly.stderr).toBe(0)
        expect(JSON.parse(schemaOnly.stdout).accepted).toBe(true)
        const substitutedGraph = { ...journal, graph: substituteGraph }
        const graphVerdict = verifyJournal(substitutedGraph)
        expect(graphVerdict.status).toBe(2)
        expect(graphVerdict.stderr).toContain("execution graph differs from the pinned journal state commitment")

        const reserializedGraph = verifyJournal({ ...journal, graph: JSON.stringify(JSON.parse(journal.graph), null, 2) })
        expect(reserializedGraph.status).toBe(2)
        expect(reserializedGraph.stderr).toContain("execution graph differs from the pinned journal state commitment")

        const alternateStateSha256 = createHash("sha256").update(substituteBytes).digest("hex")
        const priorStateDigest = (JSON.parse(journal.journalHead.body) as { resultingStateSha256: string }).resultingStateSha256
        expect(alternateStateSha256).not.toBe(priorStateDigest)
        const rewrittenHeadBody = journal.journalHead.body.replace(priorStateDigest, alternateStateSha256)
        const rewrittenHead = { descriptor: { ...journal.journalHead.descriptor,
          sha256: createHash("sha256").update(rewrittenHeadBody).digest("hex") }, body: rewrittenHeadBody }
        const headBytesVerdict = verifyJournal({ ...substitutedGraph, journalHead: { ...journal.journalHead, body: rewrittenHeadBody } })
        expect(headBytesVerdict.status).toBe(2)
        expect(headBytesVerdict.stderr).toContain("journal head bytes differ from their descriptor")
        const headPinVerdict = verifyJournal({ ...substitutedGraph, journalHead: rewrittenHead })
        expect(headPinVerdict.status).toBe(2)
        expect(headPinVerdict.stderr).toContain("journal descriptor differs from the trusted head SHA-256")

        const history = yield* runtime.history
        const historical = history.find(receipt => receipt.commit.stateRevision === canonical.revision - 1)
        if (historical === undefined) return yield* Effect.fail("Expected a real historical journal commit")
        const olderHead = yield* journalCommitSource(historical)
        const oldHeadCurrentGraph = verifyJournal({ ...journal, journalHead: olderHead }, olderHead.descriptor.sha256)
        expect(oldHeadCurrentGraph.status).toBe(2)
        expect(oldHeadCurrentGraph.stderr).toContain("execution graph revision differs from the pinned journal head")

        const replay = yield* replayComposedWitness(root, runtime, journal)
        const verifyReplay = (witness: unknown, head = snapshot.journalHead.sha256) =>
          invokeRawComposedText(JSON.stringify(witness), snapshot.schema.content.sha256, head, true)
        const replayVerified = verifyReplay(replay)
        expect(replayVerified.status, replayVerified.stderr).toBe(0)
        expect(JSON.parse(replayVerified.stdout)).toEqual({ contract: replay.contract, accepted: true, planned: 2, observed: 2 })
        const downgradeReplay = verifyReplay(journal)
        expect(downgradeReplay.status).toBe(2)
        expect(downgradeReplay.stderr).toContain("expected replay-bound raw witness")
        const unspecifiedReplay = verifyJournal(replay)
        expect(unspecifiedReplay.status).toBe(2)
        expect(unspecifiedReplay.stderr).toContain("requires --require-replay")

        const grantSource = grantEvidenceFor(replay, grants())
        const authorized = grantWitnessFor(replay, grantSource)
        const verifyGranted = (value: unknown, digest = authorized.digest, head = snapshot.journalHead.sha256) =>
          invokeRawComposedText(JSON.stringify(value), snapshot.schema.content.sha256, head, true, digest)
        const verdict = verifyGranted(authorized.witness)
        expect(verdict.status, verdict.stderr).toBe(0)
        expect(JSON.parse(verdict.stdout)).toEqual({ contract: authorized.witness.contract, accepted: true, planned: 2, observed: 2 })
        expect(verifyReplay(authorized.witness).stderr).toContain("requires --grant-evidence-sha256")
        expect(verifyGranted(replay).stderr).toContain("expected grant-bound raw witness")
        const changedBody = verifyGranted({ ...authorized.witness, grantEvidence: authorized.witness.grantEvidence + " " })
        expect(changedBody.status).toBe(2)
        expect(changedBody.stderr).toContain("grant evidence differs from the trusted SHA-256")

        const rejectGrantEvidence = (evidence: GrantEvidence, detail: string) => {
          const altered = grantWitnessFor(replay, evidence)
          const refused = verifyGranted(altered.witness, altered.digest)
          expect(refused.status).toBe(2)
          expect(refused.stderr).toContain(detail)
        }
        const unmatched = "grant evidence does not authorize each exact replay commit"
        const before = grantSource.transitions
        rejectGrantEvidence({ ...grantSource, transitions: before.slice(1) }, unmatched)
        rejectGrantEvidence({ ...grantSource, transitions: [...before].reverse() }, unmatched)
        rejectGrantEvidence({ ...grantSource, journalLineageId: "journal:independent" },
          "grant evidence names a different schema, journal lineage, or head")

        const grant = grants()[0]!
        const nativeGrantInputs = before.map((_, index) => referenceGrantInput(replay, index))
        const activeSha256 = snapshot.schema.content.sha256
        expect(nativeGrantInputs.every(input => canonicalAtomV2ReferenceGrantDecision(activeSha256, grants(), input) === null)).toBe(true)
        const grantCases = [
          [[], "NOT_GRANTED"],
          [[{ ...grant, scopes: ["scope:withdrawn"] }], "SCOPE_DENIED"],
          [[{ ...grant, allowedWriteOwners: [groupOwner] }], "OWNER_DENIED"]
        ] as const
        for (const [denied, code] of grantCases) {
          expect(canonicalAtomV2ReferenceGrantDecision(activeSha256, denied, nativeGrantInputs[0]!)).toBe(code)
          rejectGrantEvidence({ ...grantSource, transitions: [{ ...before[0]!, grants: denied }, ...before.slice(1)] }, unmatched)
        }
        const foreignSchemaGrant = [{ ...grant, schemaContentSha256: "0".repeat(64) }]
        expect(Either.isLeft(yield* Effect.either(validateCanonicalAtomV2ContentGrantConfiguration(snapshot.schema, foreignSchemaGrant)))).toBe(true)
        rejectGrantEvidence({ ...grantSource, transitions: [{ ...before[0]!, grants: foreignSchemaGrant }, ...before.slice(1)] },
          "reference grant names a different active schema")

        const forgedGrant = yield* rewriteReplay(replay, {
          name: "forged-reference", receipt: (receipt, revision) => revision === 1
            ? { ...receipt, authorizationRef: "authorization:unlisted" } : receipt,
          nativeCode: "NOT_GRANTED", leanDetail: unmatched
        })
        expect(forgedGrant.nativeFailure).toBeUndefined()
        const forgedGrantHead = forgedGrant.witness.journalHead.descriptor.sha256
        const structurallyAccepted = verifyReplay(forgedGrant.witness, forgedGrantHead)
        expect(structurallyAccepted.status, structurallyAccepted.stderr).toBe(0)
        expect(JSON.parse(structurallyAccepted.stdout).accepted).toBe(true)
        expect(canonicalAtomV2ReferenceGrantDecision(activeSha256, grants(), referenceGrantInput(forgedGrant.witness, 0))).toBe("NOT_GRANTED")
        const forgedAuthorization = grantWitnessFor(forgedGrant.witness, grantEvidenceFor(forgedGrant.witness, grants()))
        const forgedRefused = verifyGranted(forgedAuthorization.witness, forgedAuthorization.digest, forgedGrantHead)
        expect(forgedRefused.status).toBe(2)
        expect(forgedRefused.stderr).toContain(unmatched)

        const { records, envelopes } = replay.journalReplay
        expect(records).toHaveLength(canonical.revision + 1)
        const missingCommit = verifyReplay({ ...replay, journalReplay: { records: [records[0]!, records.at(-1)!], envelopes } })
        expect(missingCommit.status).toBe(2)
        expect(missingCommit.stderr).toContain("replay must include every commit through the pinned head")
        const reorder = verifyReplay({ ...replay, journalReplay: { records: [records[0]!, ...records.slice(1).reverse()], envelopes } })
        expect(reorder.status).toBe(2)
        expect(reorder.stderr).toContain("replay commit does not extend its predecessor")
        const missingEnvelope = verifyReplay({ ...replay, journalReplay: { records, envelopes: envelopes.slice(1) } })
        expect(missingEnvelope.status).toBe(2)
        expect(missingEnvelope.stderr).toContain("replay write envelope is absent or duplicated")

        const forgedRecords = [records[0]!]
        for (const source of records.slice(1)) {
          const commit = JSON.parse(source.body) as CanonicalAtomV2StateJournalCommit
          const falseDigest = "0".repeat(64)
          const previousStateSha256 = forgedRecords.length === 1 ? falseDigest : commit.previousStateSha256
          const bytes = yield* canonicalAtomV2StateJournalRecordBytes({
            ...commit, predecessor: forgedRecords.at(-1)!.descriptor, previousStateSha256
          })
          forgedRecords.push({ descriptor: { ...source.descriptor, byteLength: bytes.byteLength,
            sha256: createHash("sha256").update(bytes).digest("hex") }, body: utf8Text(bytes) })
        }
        const forgedHead = forgedRecords.at(-1)!
        expect(forgedHead.descriptor.sha256).not.toBe(snapshot.journalHead.sha256)
        const headOnly = verifyJournal({ ...journal, journalHead: forgedHead }, forgedHead.descriptor.sha256)
        expect(headOnly.status, headOnly.stderr).toBe(0)
        expect(JSON.parse(headOnly.stdout).accepted).toBe(true)
        const forged = verifyReplay({ ...replay, journalHead: forgedHead,
          journalReplay: { records: forgedRecords, envelopes } }, forgedHead.descriptor.sha256)
        expect(forged.status).toBe(2)
        expect(forged.stderr).toContain("replay commit does not extend its predecessor")

        const earlierEvidence = canonical.atoms.find(atom => atom.key.atomUid === "participant:evidence")!
        const counterexamples: readonly TransitionCounterexample[] = [
          { name: "missing-read-set", receipt: (receipt, revision) => revision === 2 ? { ...receipt, readSet: [] } : receipt,
            nativeCode: "READ_SET_INVALID", leanDetail: "replay reference or source is absent from the read set" },
          { name: "future-provenance", atom: { ...earlierEvidence,
              provenance: { ...earlierEvidence.provenance, mode: "OBSERVATION", sourceRef: replacement.key } },
            nativeCode: "REFERENCE_INVALID", leanDetail: "canonical provenance source is absent" },
          { name: "late-bootstrap", atom: { ...replacement,
              provenance: { ...replacement.provenance, mode: "BOOTSTRAP", sourceRef: null } },
            nativeCode: "PROVENANCE_INVALID", leanDetail: "replay uses bootstrap provenance after bootstrap closed" },
          { name: "invalid-instant", receipt: (receipt, revision) => revision === 2
              ? { ...receipt, decidedAt: "2026-02-30T00:00:00.000Z" } : receipt,
            nativeCode: "PROVENANCE_INVALID", leanDetail: "replay receipt does not name a real UTC millisecond instant" }
        ]
        for (const counterexample of counterexamples) {
          const { witness, nativeFailure } = yield* rewriteReplay(replay, counterexample)
          expect(nativeFailure, counterexample.name).toBe(counterexample.nativeCode)
          const head = witness.journalHead.descriptor.sha256
          const validHead = verifyJournal({ ...witness, contract: journal.contract }, head)
          expect(validHead.status, validHead.stderr).toBe(0)
          expect(JSON.parse(validHead.stdout).accepted).toBe(true)
          const refused = verifyReplay(witness, head)
          expect(refused.status, refused.stderr).toBe(2)
          expect(refused.stderr).toContain(counterexample.leanDetail)
        }

        const { schema: _schema, ...legacyFields } = raw
        const legacy = { ...legacyFields, contract: "hswm-composed-semantic-raw-witness/v1" }
        const oldVerdict = invokeRawComposedText(JSON.stringify(legacy), null)
        expect(oldVerdict.status, oldVerdict.stderr).toBe(0)
        expect(JSON.parse(oldVerdict.stdout)).toMatchObject({ contract: legacy.contract, accepted: true })
        const downgrade = invokeRawComposed(legacy)
        expect(downgrade.status).toBe(2)
        expect(downgrade.stderr).toContain("expected schema-bound raw witness")
        const unanchored = invokeRawComposedText(JSON.stringify(raw), null)
        expect(unanchored.status).toBe(2)
        expect(unanchored.stderr).toContain("requires --schema-sha256")

        const substituteSchema = (value: HSWMCanonicalSchemaV2) => {
          const body = JSON.stringify(value)
          return { descriptor: { ...raw.schema.descriptor, byteLength: encoder.encode(body).byteLength,
            sha256: createHash("sha256").update(body).digest("hex") }, body }
        }
        const alteredBytes = raw.schema.body.replace("Bounded graph-program", "Altered graph-program")
        expect(alteredBytes).not.toBe(raw.schema.body)
        expect(encoder.encode(alteredBytes).byteLength).toBe(raw.schema.descriptor.byteLength)
        const schemaBytesTamper = invokeRawComposed({ ...raw, schema: { ...raw.schema, body: alteredBytes } })
        expect(schemaBytesTamper.status).toBe(2)
        expect(schemaBytesTamper.stderr).toContain("schema bytes differ from their descriptor")

        const alternateSchema = substituteSchema({ ...schema, bootstrapTrustStatement: "Independent fixture schema description" })
        const substituted = JSON.stringify({ ...raw, schema: alternateSchema })
        const schemaPinTamper = invokeRawComposedText(substituted)
        expect(schemaPinTamper.status).toBe(2)
        expect(schemaPinTamper.stderr).toContain("schema descriptor differs from the trusted SHA-256")
        const independentlyPinned = invokeRawComposedText(substituted, alternateSchema.descriptor.sha256)
        expect(independentlyPinned.status, independentlyPinned.stderr).toBe(0)
        expect(JSON.parse(independentlyPinned.stdout)).toMatchObject({ contract: raw.contract, accepted: true })
        const crossBound = verifyJournal({ ...journal, schema: alternateSchema }, snapshot.journalHead.sha256,
          alternateSchema.descriptor.sha256)
        expect(crossBound.status).toBe(2)
        expect(crossBound.stderr).toContain("pinned journal head binds a different schema")

        const malformedSchema = { ...schema, kinds: schema.kinds.map(kind => kind.kind === "semantic_relation"
          ? { ...kind, allowedOwners: ["owner:missing"] } : kind) }
        expect(Either.isLeft(validateHSWMCanonicalSchemaV2(malformedSchema))).toBe(true)
        const malformedSource = substituteSchema(malformedSchema)
        const schemaRule = invokeRawComposedText(JSON.stringify({ ...raw, schema: malformedSource }), malformedSource.descriptor.sha256)
        expect(schemaRule.status).toBe(2)
        expect(schemaRule.stderr).toContain("invalid canonical schema kind owners")

        const replacementOnly = (updated: CanonicalAtomV2) => canonical.atoms.map(value =>
          canonicalAtomV2KeyId(value.key) === canonicalAtomV2KeyId(replacement.key) ? updated : value)
        const unrelated = atom("relation:unrelated", relation.kind, relation.content, relation.references, 0, true)
        const a = atom("source:cycle-a", replacement.kind, replacement.content, [], 0, true)
        const b = atom("source:cycle-b", replacement.kind, replacement.content, [], 0, true)
        const schemaCases = [
          ["disallowed-owner", replacementOnly({ ...replacement, responsibilityOwner: groupOwner }),
            "canonical atom owner is outside the schema kind registry"],
          ["missing-required-role", [...canonical.atoms, { ...unrelated, references: unrelated.references.filter(ref => ref.role !== "context") }],
            "canonical role cardinality is outside schema bounds"],
          ["forbidden-role-target", [...canonical.atoms, { ...unrelated, references: unrelated.references.map(ref =>
            ref.role === "subject" ? { ...ref, target: top.key } : ref) }], "canonical role target kind is forbidden"],
          ["skipped-revision", replacementOnly({ ...replacement, key: { ...replacement.key, revisionId: 2 } }),
            "canonical revision has no immediate predecessor"],
          ["wrong-predecessor", replacementOnly({ ...replacement, references: replacement.references.map(ref =>
            ({ ...ref, target: a.key })) }).concat(a), "canonical revision must supersede its exact predecessor"],
          ["cyclic-provenance", [...canonical.atoms, { ...a, provenance: { ...a.provenance, sourceRef: b.key } },
            { ...b, provenance: { ...b.provenance, sourceRef: a.key } }], "canonical provenance contains a cycle"]
        ] as const
        for (const [, atoms, detail] of schemaCases) {
          const state = { ...canonical, atoms }
          expect(Either.isLeft(validateCanonicalAtomV2State(schema, state))).toBe(true)
          const graph = JSON.stringify(state)
          const previous = invokeRawComposedText(JSON.stringify({ ...legacy, graph }), null)
          expect(previous.status, previous.stderr).toBe(0)
          expect(JSON.parse(previous.stdout)).toMatchObject({ contract: legacy.contract, accepted: true })
          const verdict = invokeRawComposed({ ...raw, graph })
          expect(verdict.status, verdict.stderr).toBe(2)
          expect(verdict.stderr).toContain(detail)
        }

        const duplicateEnvelope = JSON.stringify(raw).replace('{"contract":', '{"contract":"ignored","contract":')
        const duplicateGraphField = raw.graph.replace(/"revision":(\d+)/, '"revision":0,"revi\\u0073ion":$1')
        expect(duplicateGraphField).not.toBe(raw.graph)
        expect(JSON.parse(duplicateGraphField)).toEqual(canonical)
        expect(Either.isLeft(parseJson(duplicateEnvelope))).toBe(true)
        expect(Either.isLeft(parseJson(duplicateGraphField))).toBe(true)

        const duplicateKey = { ...canonical, atoms: [...canonical.atoms, replacement] }
        const invalidKey = { ...canonical, atoms: [...canonical.atoms, {
          ...replacement, key: { ...replacement.key, atomUid: "unrelated|invalid" }
        }] }
        const unsafeRevision = { ...canonical, atoms: [...canonical.atoms, {
          ...replacement, key: { ...replacement.key, atomUid: "unrelated:unsafe", revisionId: Number.MAX_SAFE_INTEGER + 1 }
        }] }
        const invalidHistory = { ...canonical, acceptedTransitionIds: canonical.acceptedTransitionIds.slice(1) }
        for (const state of [duplicateKey, invalidKey, unsafeRevision, invalidHistory]) {
          expect(Either.isLeft(validateCanonicalAtomV2State(schema, state))).toBe(true)
        }

        const request = JSON.parse(primary.storedRequest) as { frame: SemanticReadFrame }
        const { frameSha256: _original, ...bare } = request.frame
        const preimage = JSON.stringify(bare)
        const duplicateRoleField = preimage.replace('"role":"subject"', '"role":"other","ro\\u006ce":"subject"')
        expect(duplicateRoleField).not.toBe(preimage)
        expect(JSON.parse(duplicateRoleField)).toEqual(bare)
        expect(Either.isLeft(parseJson(duplicateRoleField))).toBe(true)
        const modifiedFrameSha256 = createHash("sha256").update(duplicateRoleField).digest("hex")
        const modifiedFrame = duplicateRoleField.slice(0, -1) + ',"frameSha256":"' + modifiedFrameSha256 + '"}'
        const duplicateFrame = { ...raw, observed: [bindRequest(primary,
          primary.storedRequest.replace(JSON.stringify(request.frame), modifiedFrame), modifiedFrameSha256), repeated] }

        const rootObject = objects.find(item => item.descriptor.sha256 === top.content.sha256)!
        const duplicateProgramBody = rootObject.body.replace('"members":', '"members":[],"members":')
        expect(duplicateProgramBody).not.toBe(rootObject.body)
        expect(JSON.parse(duplicateProgramBody)).toEqual(JSON.parse(rootObject.body))
        expect(Either.isLeft(parseJson(duplicateProgramBody))).toBe(true)
        const programContent = { ...top.content, byteLength: encoder.encode(duplicateProgramBody).byteLength,
          sha256: createHash("sha256").update(duplicateProgramBody).digest("hex") }
        const duplicateProgram = { ...raw,
          graph: JSON.stringify({ ...canonical, atoms: canonical.atoms.map(atom =>
            canonicalAtomV2KeyId(atom.key) === canonicalAtomV2KeyId(top.key) ? { ...atom, content: programContent } : atom) }),
          objects: [...objects, { descriptor: programContent, body: duplicateProgramBody }],
          observed: raw.observed.map(item => ({ ...item, ancestry: item.ancestry.map(binding =>
            canonicalAtomV2KeyId(binding.key) === canonicalAtomV2KeyId(top.key)
              ? { ...binding, contentSha256: programContent.sha256 } : binding) }))
        }

        const strictCases = [
          ["outer-duplicate", duplicateEnvelope, "duplicate JSON key"],
          ["graph-escaped-duplicate", JSON.stringify({ ...raw, graph: duplicateGraphField }), "duplicate JSON key"],
          ["unselected-duplicate-key", JSON.stringify({ ...raw, graph: JSON.stringify(duplicateKey) }), "duplicate canonical graph key"],
          ["invalid-key", JSON.stringify({ ...raw, graph: JSON.stringify(invalidKey) }), "invalid canonical identifier"],
          ["unsafe-revision", JSON.stringify({ ...raw, graph: JSON.stringify(unsafeRevision) }), "unsafe canonical integer"],
          ["invalid-history", JSON.stringify({ ...raw, graph: JSON.stringify(invalidHistory) }), "inconsistent canonical transition history"],
          ["posted-frame-escaped-duplicate", JSON.stringify(duplicateFrame), "duplicate JSON key"],
          ["cas-program-duplicate", JSON.stringify(duplicateProgram), "duplicate JSON key"]
        ] as const
        for (const [, wire, detail] of strictCases) {
          const verdict = invokeRawComposedText(wire)
          expect(verdict.status, verdict.stderr).toBe(2)
          expect(verdict.stderr).toContain(detail)
        }

        const relationEvent = expectedFrame.event
        const readFrom = (atoms: ReadonlyArray<CanonicalAtomV2>) =>
          readLlmSemanticFrame({ ...runtime, snapshot: Effect.succeed({ ...snapshot, canonical: { ...canonical, atoms } }) },
            relation.key.atomUid, relationEvent)
        const graphWith = (atoms: ReadonlyArray<CanonicalAtomV2>) => ({ ...raw, graph: JSON.stringify({ ...canonical, atoms }) })
        const reversed = [...canonical.atoms].reverse()
        expect(yield* readFrom(reversed)).toEqual(sent[0]?.frame)
        const reordered = invokeRawComposed(graphWith(reversed))
        expect(reordered.status, reordered.stderr).toBe(0)
        expect(JSON.parse(reordered.stdout)).toEqual({ contract: raw.contract, accepted: true, planned: 2, observed: 2 })

        const alternateScope = { ...relation, key: { ...relation.key, lineageId: "lineage:alternate" } }
        const ambiguous = [...canonical.atoms, alternateScope]
        expect(Either.isLeft(resolveCurrentSemanticAtom(ambiguous, relation.key.atomUid))).toBe(true)
        expect(yield* Effect.either(readFrom(ambiguous))).toMatchObject({ _tag: "Left", left: { code: "RELATION_MISSING",
          detail: "relation UID is ambiguous across schema/lineage; use a scoped runtime" } })
        expectRawComposedRejection(graphWith(ambiguous))

        const successor = { ...relation, key: { ...relation.key, revisionId: relation.key.revisionId + 1 },
          references: [{ referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: relation.key },
            ...relation.references] }
        const staleTarget = [...canonical.atoms, successor]
        const updated = yield* readFrom(staleTarget)
        expect(updated.relation.key).toEqual(successor.key)
        expect(updated.roles).toEqual(sent[0]?.frame.roles)
        expectRawComposedRejection(graphWith(staleTarget))

        const withoutPinned = canonical.atoms.filter(atom => canonicalAtomV2KeyId(atom.key) !== canonicalAtomV2KeyId(shared.key))
        expect(yield* Effect.either(readFrom(withoutPinned))).toMatchObject({ _tag: "Left", left: { code: "ROLE_INVALID" } })
        expectRawComposedRejection(graphWith(withoutPinned))
        expectRawComposedRejection({ ...raw, observed: raw.observed.map(observation => changeFrame(observation, frame => ({
          ...frame, roles: frame.roles.map(role => role.key.atomUid === shared.key.atomUid
            ? { ...role, key: replacement.key, contentSha256: replacement.content.sha256, contentUtf8: replacementText }
            : role)
        }))) })
        const wrongObjects = objects.map(object => object.descriptor.sha256 === top.content.sha256
          ? { ...object, body: object.body.replace('"copy"', '"leaf"') } : object)
        const rawRejected = [
          { ...raw, observed: [repeated, primary] },
          { ...raw, observed: [{ ...primary, ancestry: primary.ancestry.slice(1) }, repeated] },
          { ...raw, observed: [{ ...primary, storedRequest: repeated.storedRequest }, repeated] },
          { ...raw, observed: [{ ...primary, storedTrace: repeated.storedTrace }, repeated] },
          { ...raw, observed: [changeFrame(primary, frame => ({ ...frame, stateRevision: frame.stateRevision + 1 })), repeated] },
          { ...raw, observed: [changeFrame(primary, frame => ({ ...frame, roles: [...frame.roles].reverse() })), repeated] },
          { ...raw, observed: [changeFrame(primary, frame => ({ ...frame, roles: frame.roles.map((role, index) => index
            ? role : { ...role, contentUtf8: role.contentUtf8 + "?" }) })), repeated] },
          { ...raw, observed: [changeFrame(primary, frame => ({ ...frame, relation: { ...frame.relation, semantic: {
            ...frame.relation.semantic, exceptionRefs: [...frame.relation.semantic.exceptionRefs].reverse() } } })), repeated] },
          { ...raw, observed: [primary] },
          { ...raw, graph: JSON.stringify({ ...canonical, revision: canonical.revision + 1 }) },
          { ...raw, graph: JSON.stringify({ ...canonical, atoms: canonical.atoms.map(atom => atom.key.atomUid === expectedFrame.relationKey.atomUid
            ? { ...atom, references: [...atom.references].reverse() } : atom) }) },
          { ...raw, graph: JSON.stringify({ ...canonical, atoms: [...canonical.atoms, { ...top, key: { ...top.key, revisionId: 1 } }] }) },
          { ...raw, objects: wrongObjects },
          { ...raw, objects: objects.filter(object => object.descriptor.sha256 !== top.content.sha256) }
        ]
        for (const mutation of rawRejected) expectRawComposedRejection(mutation)

        const swapText = (body: string) => body.replace("문맥", "맥문")
        const changedObjects = objects.map(object => {
          if (object.descriptor.sha256 !== shared.content.sha256) return object
          const body = swapText(object.body)
          expect(body).not.toBe(object.body)
          expect(encoder.encode(body).byteLength).toBe(object.descriptor.byteLength)
          return { ...object, body }
        })
        const changeSharedRoleText = (frame: SemanticReadFrame): SemanticReadFrame => ({
          ...frame, roles: frame.roles.map(role => role.key.atomUid === shared.key.atomUid
            ? { ...role, contentUtf8: swapText(role.contentUtf8) } : role)
        })
        const coordinatedChange = { ...raw, objects: changedObjects,
          observed: raw.observed.map(observation => changeFrame(observation, changeSharedRoleText)) }
        const objectVerdict = invokeRawComposed(coordinatedChange)
        expect(objectVerdict.status).toBe(2)
        expect(objectVerdict.stderr).toContain("graph object byte length or SHA-256 differs from descriptor")

        const trace = JSON.parse(primary.storedTrace) as { request: CanonicalAtomV2["content"] }
        const differentDigest = createHash("sha256").update(repeated.storedRequest).digest("hex")
        expect(differentDigest).not.toBe(trace.request.sha256)
        const wrongRequestDigest = { ...raw, observed: [
          { ...primary, storedTrace: JSON.stringify({ ...trace, request: { ...trace.request, sha256: differentDigest } }) },
          repeated
        ] }
        const requestVerdict = invokeRawComposed(wrongRequestDigest)
        expect(requestVerdict.status).toBe(2)
        expect(requestVerdict.stderr).toContain("stored request byte length or SHA-256 differs from trace descriptor")

        const mirroredDigest = JSON.parse(primary.storedRequest) as { frame: SemanticReadFrame }
        const inventedSha256 = "0".repeat(64)
        expect(mirroredDigest.frame.frameSha256).not.toBe(inventedSha256)
        mirroredDigest.frame = { ...mirroredDigest.frame, frameSha256: inventedSha256 }
        const mirrored = bindRequest(primary, JSON.stringify(mirroredDigest), inventedSha256)

        const reescaped = primary.storedRequest.replace("문", "\\ubb38")
        expect(reescaped).not.toBe(primary.storedRequest)
        expect(JSON.parse(reescaped)).toEqual(JSON.parse(primary.storedRequest))
        const reencoded = bindRequest(primary, reescaped)
        for (const modified of [mirrored, reencoded]) {
          const verdict = invokeRawComposed({ ...raw, observed: [modified, repeated] })
          expect(verdict.status).toBe(2)
          expect(verdict.stderr).toContain("native frame SHA-256 differs from exact request frame bytes")
        }
      }
    }).pipe(Effect.provide(layer(root)))))
}).pipe(Effect.provide(noSubprocess)))

it.effect("learns from a formed three-role coalition and resumes only the untouched leaf after restart", () => withRoot(root => {
  const roles = ["group", "leaf", "copy"]
  const files = {
    shared: join(root, "shared.mjs"), groupAlt: join(root, "group-alt.mjs"),
    leafAlt: join(root, "leaf-alt.mjs"), checker: join(root, "checker.mjs")
  }
  for (const [id, path] of Object.entries(files)) {
    writeFileSync(path, id === "leafAlt" ? "\uFEFFexport const invalid = ;\n" : "export const valid = 1;\n", { flag: "wx", mode: 0o600 })
  }
  const sourceBytes = readFileSync(files.leafAlt)
  const sourceText = new TextDecoder("utf-8", { fatal: true }).decode(sourceBytes)
  const sourceSha256 = createHash("sha256").update(sourceBytes).digest("hex")
  const repeatedSourceRoles = (frame: SemanticReadFrame) => frame.roles
    .filter(role => role.key.atomUid === "source:leafAlt")
    .map(role => [role.role, role.contentSha256])
  const expectedSourceRoles = [["subject", sourceSha256], ["evidence", sourceSha256]]
  const learnedRule = " Treat the bound failed Node syntax check as an invalid verdict."
  const nodeChecks: Array<[string, number]> = []
  const syntaxCheck = (id: keyof typeof files) => {
    const checked = spawnSync(process.execPath, ["--check", files[id]], { env: {}, timeout: 3000 })
    expect(checked.error).toBeUndefined()
    expect(checked.signal).toBeNull()
    expect(checked.status).not.toBeNull()
    nodeChecks.push([id, checked.status!])
    return checked.status === 0 ? "valid" : "invalid"
  }
  let dispatches = 0
  const postedBodies: Uint8Array[] = []
  const receivedBodies: string[] = []
  const captureWitness = process.env["HSWM_RUN_SEMANTIC_LEAN"] === "1"
  const http: AdaptiveHttpClientShape = { postJson: request => Effect.sync(() => {
    const wire = JSON.parse(new TextDecoder().decode(request.body))
    const frame = JSON.parse(wire.messages[0].content).frame
    const event = JSON.parse(frame.event)
    expect(event.inputEvent).toBe("same bounded syntax review")
    const id = event.stepEvent as keyof typeof files
    expect(Object.hasOwn(files, id)).toBe(true)
    dispatches += 1
    if (captureWitness) postedBodies.push(request.body.slice())
    if (id === "leafAlt") {
      expect(repeatedSourceRoles(frame)).toEqual(expectedSourceRoles)
      expect(frame.roles.find((role: SemanticReadFrame["roles"][number]) => role.role === "evidence"))
        .toMatchObject({ contentUtf8: sourceText, contentSha256: sourceSha256 })
    }
    const prediction = id === "leafAlt" ? "valid" : syntaxCheck(id)
    const received = JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      prediction, uncertainty: "local scripted prediction"
    }) } }] })
    if (captureWitness) receivedBodies.push(received)
    return encoder.encode(received)
  }) }
  const input = { programUid: "program:formed", maximumDepth: 2, maximumSteps: 3,
    inputEvent: "same bounded syntax review", kernels: { "kernel:fixture": cell }, http }
  const form = (revisionId: number, maximumReservation: number, context = key("context"), maximumSteps = input.maximumSteps) => ({
    context, roles, maximumReservation, maximumSteps,
    target: { key: key(input.programUid, revisionId), owner, authorizationRef, scope, decidedAt: "2026-09-28T00:00:00.000Z" } })
  const dispatch = (denyGroup: boolean) => Effect.gen(function* () {
    const planned = yield* describeComposedSemanticProgramScope(input)
    const grants = planned.scope.leaves.flatMap(leaf => leaf.owners.map(owner => ({
      owner, path: leaf.path, maximumOutputTokens: leaf.requestedOutputTokens
    })))
    if (denyGroup) {
      const denied = yield* Effect.either(runScopedComposedSemanticProgram({ ...input, authorization: { scopeSha256: planned.scopeSha256,
        grants: grants.filter(grant => grant.owner !== groupOwner) } }))
      expect(Either.isLeft(denied) && "code" in denied.left && denied.left.code).toBe("COMPOSITION_SCOPE_DENIED")
      expect(dispatches).toBe(0)
    }
    const start = postedBodies.length
    const authorization = { scopeSha256: planned.scopeSha256, grants }
    const executed = yield* runScopedComposedSemanticProgram({ ...input, authorization })
    if (denyGroup && captureWitness) {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      const raw = yield* rawComposedWitness(runtime, executed, postedBodies.slice(start), input.inputEvent)
      const verdict = invokeRawComposed(raw)
      expect(verdict.status, verdict.stderr).toBe(0)
      expect(JSON.parse(verdict.stdout)).toEqual({ contract: raw.contract, accepted: true, planned: 3, observed: 3 })
      expectRawComposedRejection({ ...raw, inputEvent: "a different episode" })
      const snapshot = (yield* runtime.snapshot).canonical
      const graph = JSON.stringify({ ...snapshot, atoms: snapshot.atoms.map(atom =>
        atom.key.atomUid === raw.root.atomUid && atom.key.revisionId === raw.root.revisionId
          ? { ...atom, references: [...atom.references.slice(0, -2), ...atom.references.slice(-2).reverse()] } : atom) })
      expectRawComposedRejection({ ...raw, graph })
    }
    return { executed, posted: postedBodies.slice(start), received: receivedBodies.slice(start),
      scopeBody: JSON.stringify(planned.scope), authorization }
  })
  const initial = seed.pipe(Effect.andThen(Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const initialAtoms = (yield* runtime.snapshot).canonical.atoms
    const context = initialAtoms.find(atom => atom.key.atomUid === "context")!
    const source = atom("source:leafAlt", "semantic_participant", yield* runtime.stageContent("text/plain", sourceBytes), [], 0, true)
    const relation = atom("relation:leafAlt", "semantic_relation",
      yield* runtime.stageContent(HSWM_LLM_SEMANTIC_RELATION_MEDIA_TYPE, encoder.encode(JSON.stringify(relationPayload("leafAlt")))),
      semanticRefs(source, context, source), 0, true)
    const leafPrograms = new Map<string, CanonicalAtomV2>()
    for (const [id, responsibilityOwner] of [["shared", owner], ["groupAlt", groupOwner], ["leafAlt", owner], ["checker", groupOwner]] as const) {
      const original = programContent(["a"])
      const body = { ...original, steps: original.steps.map(step => ({ ...step, event: id })) }
      const content = yield* runtime.stageContent(HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE, encoder.encode(JSON.stringify(body)))
      leafPrograms.set(id, { ...atom(`program:${id}`, HSWM_SEMANTIC_PROGRAM_KIND, content,
        [{ referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "a", target: id === "leafAlt" ? relation.key : key("relation:a") }], 0, true), responsibilityOwner })
    }
    leafPrograms.set("wide", yield* composition(runtime, "program:wide", [["leaf", key("program:order")]]))
    const thick = yield* composition(runtime, "program:thick",
      roles.map(role => [role, key("program:order")] as const))
    leafPrograms.set("thick", thick)
    leafPrograms.set("heavy", yield* composition(runtime, "program:heavy",
      [["group", thick.key], ["leaf", thick.key], ["copy", key("program:wide")]]))
    const programsToWrite = [...leafPrograms.values()]
    leafPrograms.set("order", initialAtoms.find(atom => atom.key.atomUid === "program:order")!)
    const offer = (id: string, role: string, member: string, reservation: number, context = key("context"), revision = 0) => Effect.gen(function* () {
      const program = leafPrograms.get(member)!
      const content = yield* runtime.stageContent(SEMANTIC_COALITION_OFFER_MEDIA,
        encoder.encode(JSON.stringify({ contract: "hswm-semantic-coalition-offer/v1", role, reservation })))
      return { ...atom(`offer:${id}`, SEMANTIC_COALITION_OFFER_KIND, content, [
        ...(revision === 0 ? [] : [{ referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: key(`offer:${id}`, revision - 1) }]),
        { referenceType: SEMANTIC_COALITION_BINDING, role: "context", target: context },
        { referenceType: SEMANTIC_COALITION_BINDING, role: "member", target: program.key }
      ], revision, true), responsibilityOwner: program.responsibilityOwner }
    })
    const offers = [yield* offer("group-shared", "group", "shared", 1), yield* offer("group-alt", "group", "groupAlt", 3),
      yield* offer("leaf-shared", "leaf", "shared", 1), yield* offer("leaf-alt", "leaf", "leafAlt", 6),
      yield* offer("group-wide", "group", "wide", 1), yield* offer("checker", "copy", "checker", 2),
      yield* offer("other-context", "group", "shared", 4, key("subject"))]
    const hostContext = atom("context:host-budget", "semantic_participant",
      yield* runtime.stageContent("text/plain", encoder.encode("host maximum steps")), [], 0, true)
    const hostOffers = [yield* offer("host-heavy", "group", "heavy", 1, hostContext.key),
      yield* offer("host-wide", "group", "wide", 2, hostContext.key),
      yield* offer("host-leaf", "leaf", "order", 1, hostContext.key),
      yield* offer("host-copy", "copy", "checker", 1, hostContext.key)]
    yield* submit(runtime, [source, relation, hostContext, ...programsToWrite, ...offers, ...hostOffers], "seed:coalition-offers",
      [key("context"), key("subject"), key("relation:a"), key("program:order")])
    const { maximumSteps: _stepLimit, ...hostRequest } = form(0, 4, hostContext.key)
    const hostTarget = { ...hostRequest.target, key: key("program:host-budget") }
    expect(yield* prepareSemanticCoalition(runtime, { ...hostRequest, maximumReservation: 3, target: hostTarget }))
      .toMatchObject({ status: "HELD", reason: "NO_AFFORDABLE_DISTINCT_MEMBERS" })
    const host = yield* prepareSemanticCoalition(runtime, { ...hostRequest, target: hostTarget })
    if (host.status !== "FORMED") throw new Error("Expected the default host cap to retain the feasible alternative")
    expect(host.receipt).toMatchObject({ maximumSteps: 16, plannedSteps: 5, reservation: 4 })
    expect(host.receipt.offers.find(item => item.offer.atomUid === "offer:host-heavy")?.steps).toBe(14)
    yield* runtime.submit(host.candidate)
    const hostScope = yield* describeComposedSemanticProgramScope({ ...input, programUid: hostTarget.key.atomUid, maximumSteps: 16 })
    expect(hostScope.scope.leaves).toHaveLength(5)
    const before = (yield* runtime.snapshot).canonical
    const reads: string[] = []
    const tracked = { ...runtime, readContent: (c: CanonicalAtomV2["content"]) => { reads.push(c.sha256); return runtime.readContent(c) } }
    expect(yield* prepareSemanticCoalition(tracked, form(0, 5))).toMatchObject({ status: "HELD", reason: "NO_AFFORDABLE_DISTINCT_MEMBERS" })
    expect(reads).not.toContain(offers.at(-1)!.content.sha256)
    expect(yield* prepareSemanticCoalition(runtime, form(0, 6, key("subject")))).toMatchObject({ status: "HELD", missingRoles: ["leaf", "copy"] })
    const loose = yield* prepareSemanticCoalition(runtime, form(0, 6, key("context"), 4))
    if (loose.status !== "FORMED") throw new Error("Expected the less expensive four-step coalition")
    expect(loose.receipt).toMatchObject({ contract: "hswm-semantic-coalition-formation/v2", maximumSteps: 4, plannedSteps: 4, reservation: 4 })
    expect(loose.receipt.selected[0]).toEqual(key("offer:group-wide"))
    expect(loose.receipt.offers.find(item => item.offer.atomUid === "offer:group-wide")?.steps).toBe(2)
    const { maximumSteps: _defaultLimit, ...defaultRequest } = form(0, 6)
    expect(yield* prepareSemanticCoalition(runtime, defaultRequest)).toMatchObject({
      status: "FORMED", receipt: { maximumSteps: 16, plannedSteps: 4, reservation: 4 }
    })
    const first = yield* prepareSemanticCoalition(runtime, form(0, 6))
    if (first.status !== "FORMED") throw new Error("Expected a feasible three-role coalition")
    expect(first.receipt).toMatchObject({ maximumSteps: 3, plannedSteps: 3, reservation: 6 })
    expect(first.receipt.selected.map(item => item.atomUid)).toEqual(["offer:group-alt", "offer:leaf-shared", "offer:checker"])
    expect((yield* runtime.snapshot).canonical).toEqual(before)
    const denied = { ...first.candidate, command: { ...first.candidate.command, authorizationRef: "unknown" } }
    expect(Either.isLeft(yield* Effect.either(runtime.submit(denied)))).toBe(true)
    yield* runtime.submit(first.candidate)
    expect((yield* dispatch(true)).executed.traces.map(item => item.trace.prediction)).toEqual(["valid", "valid", "valid"])
    const stale = yield* prepareSemanticCoalition(runtime, form(1, 9))
    if (stale.status !== "FORMED") throw new Error("Expected affordable unchanged reservation")
    yield* submit(runtime, [yield* offer("group-alt", "group", "groupAlt", 8, key("context"), 1)], "change:group-reservation",
      [key("offer:group-alt"), key("program:groupAlt"), key("context")])
    expect(Either.isLeft(yield* Effect.either(runtime.submit(stale.candidate)))).toBe(true)
    const former = yield* Effect.either(describeComposedSemanticProgramScope(input))
    expect(Either.isLeft(former) && "code" in former.left && former.left.code).toBe("TARGET_NOT_CURRENT")
    expect(nodeChecks).toHaveLength(3)
    const changed = yield* prepareSemanticCoalition(runtime, form(1, 9))
    if (changed.status !== "FORMED") throw new Error("Expected another affordable coalition")
    const retainedRoster = changed.receipt.offers.filter(o => first.receipt.selected.some(k => k.atomUid === o.offer.atomUid))
    expect(retainedRoster.reduce((sum, o) => sum + o.reservation, 0)).toBe(11)
    expect(changed.receipt.reservation).toBe(9)
    expect(changed.receipt.selected.map(item => item.atomUid)).toEqual(["offer:group-shared", "offer:leaf-alt", "offer:checker"])
    yield* runtime.submit(changed.candidate)
    return changed.evidence
  })), Effect.provide(layer(root)))
  const learned = initial.pipe(Effect.flatMap(evidence => Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const current = (yield* runtime.snapshot).canonical.atoms.find(a => a.key.atomUid === input.programUid && a.key.revisionId === 1)!
    expect(current.provenance.evidenceSha256).toBe(evidence.sha256)
    const receipt = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(evidence)))
    expect(receipt.selected.map((offer: CanonicalAtomV2Key) => offer.atomUid)).toEqual(["offer:group-shared", "offer:leaf-alt", "offer:checker"])
    const opening = yield* runtime.snapshot
    const capture = yield* dispatch(false)
    const before = capture.executed
    expect(before.traces.map(item => item.trace.prediction)).toEqual(["valid", "valid", "valid"])
    const leafIndex = before.traces.findIndex(item => item.path[0] === "leaf")
    const leaf = before.traces[leafIndex]!
    expect(leaf.trace.relationKey).toEqual(key("relation:leafAlt"))
    expect(readFileSync(files.leafAlt)).toEqual(sourceBytes)
    const observed = syntaxCheck("leafAlt")
    expect(observed).toBe("invalid")
    const outcome = yield* stageLlmSemanticOutcome(runtime, leaf.trace, observed, `node:--check:sha256:${sourceSha256}`)
    let failedComparison: NodeComparison | undefined
    if (captureWitness) {
      const raw = yield* rawComposedWitness(runtime, before, capture.posted, input.inputEvent)
      const journal = yield* journalComposedWitness(runtime, raw, opening.journalHead)
      const replay = yield* replayComposedWitness(root, runtime, journal)
      const authorized = grantWitnessFor(replay, grantEvidenceFor(replay, grants()))
      const exitCode = nodeChecks.at(-1)![1]
      const { witnessed } = yield* transportWitnessFor(runtime, raw, before, authorized, capture, cell,
        { sourceSha256, exitCode, outcome, leafIndex })
      const verify = (candidate: typeof witnessed) => invokeRawComposedText(JSON.stringify(candidate), opening.schema.content.sha256,
        opening.journalHead.sha256, true, authorized.digest, transportHash(candidate.transportEvidence))
      const failed = verify(witnessed)
      expect(failed.status, failed.stderr).toBe(0)
      const actual = JSON.parse(failed.stdout) as { nodeComparison: NodeComparison }
      expect(actual).toEqual({ contract: witnessed.contract, accepted: true, planned: 3, observed: 3,
        nodeComparison: { path: leaf.path, traceSha256: leaf.trace.traceSha256, sourceSha256,
          outcomeSha256: outcome.outcomeContent.sha256, prediction: "valid", observed: "invalid", agrees: false } })
      failedComparison = actual.nodeComparison

      const claimedSuccess = yield* stageLlmSemanticOutcome(runtime, leaf.trace, "valid", outcome.source)
      const replaced = yield* transportWitnessFor(runtime, raw, before, authorized, capture, cell,
        { sourceSha256, exitCode, outcome: claimedSuccess, leafIndex })
      const refused = verify(replaced.witnessed)
      expect(refused.status).toBe(2)
      expect(refused.stderr).toContain("stored outcome differs from the independent Node result or exact trace")
    }
    let learningCalls = 0
    const revisionHttp: AdaptiveHttpClientShape = { postJson: request => Effect.sync(() => {
      learningCalls += 1
      const wire = JSON.parse(new TextDecoder().decode(request.body))
      const body = JSON.parse(wire.messages[0].content)
      expect(body.contract).toBe("hswm-llm-semantic-learn/v1")
      expect(body.outcome).toMatchObject({ traceSha256: leaf.trace.traceSha256, observed })
      expect(repeatedSourceRoles(body.frame)).toEqual(expectedSourceRoles)
      expect(body.frame.roles.find((role: SemanticReadFrame["roles"][number]) => role.role === "evidence"))
        .toMatchObject({ contentSha256: sourceSha256 })
      const { semanticText, disposition, uncertainty, exceptionRefs } = body.frame.relation.semantic
      return encoder.encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        semanticText: semanticText + learnedRule, disposition, uncertainty, exceptionRefs
      }) } }] }))
    }) }
    const learn = () => learnLlmSemanticRelation(runtime, leaf.trace, outcome, cell, revisionHttp, authorizationRef, scope,
      "2026-09-28T00:00:00.000Z", {
        admit: proposal => Effect.gen(function* () {
          expect(proposal.candidate.command.writes).toHaveLength(1)
          expect(proposal.candidate.command.writes[0]).toMatchObject({ key: key("relation:leafAlt", 1), responsibilityOwner: owner,
            provenance: { sourceRef: leaf.trace.relationKey, evidenceSha256: outcome.outcomeContent.sha256 } })
          const refused = { ...proposal.candidate, command: { ...proposal.candidate.command, authorizationRef: "unlisted" } }
          expect(Either.isLeft(yield* Effect.either(runtime.submit(refused)))).toBe(true)
          const groupAdmission = makeCanonicalAtomV2DurableRuntimeFileLayer(root, "journal:semantic-program:test",
            schemaBytes.right, grants().map(grant => ({ ...grant, allowedWriteOwners: [groupOwner] })))
          const crossed = yield* Effect.gen(function* () {
            const groupRuntime = yield* CanonicalAtomV2DurableRuntime
            return yield* groupRuntime.submit(proposal.candidate)
          }).pipe(Effect.provide(groupAdmission), Effect.either)
          expect(crossed).toMatchObject({ _tag: "Left", left: { reason: "OWNER_DENIED" } })
          const result = yield* runtime.submit(proposal.candidate)
          expect(proposal.affectedKeys).toEqual([leaf.trace.relationKey, key("source:leafAlt"), key("context")])
          return result
        })
      })
    const admitted = yield* learn()
    expect(admitted.receipt.commit.predecessor).toEqual(opening.journalHead)
    expect(admitted.receipt.commit.receipt).toMatchObject({
      transitionId: "semantic-learn:" + leaf.trace.traceSha256, provenanceSha256: outcome.outcomeContent.sha256,
      writeSet: [key("relation:leafAlt", 1)]
    })
    expect(admitted.receipt.commit.receipt.readSet.map(canonicalAtomV2KeyId).sort()).toEqual(
      [key("context"), leaf.trace.relationKey, key("source:leafAlt")].map(canonicalAtomV2KeyId).sort())
    const duplicate = yield* Effect.either(learn())
    expect(Either.isLeft(duplicate) && "code" in duplicate.left && duplicate.left.code).toBe("FRAME_STALE")
    expect(learningCalls).toBe(1)
    const staleScope = yield* Effect.either(describeComposedSemanticProgramScope(input))
    expect(Either.isLeft(staleScope) && "code" in staleScope.left && staleScope.left.code).toBe("TARGET_NOT_CURRENT")
    expect(yield* prepareSemanticCoalition(runtime, form(2, 9))).toMatchObject({
      status: "HELD", reason: "NO_AFFORDABLE_DISTINCT_MEMBERS", missingRoles: []
    })
    expect(dispatches).toBe(6)
    const snapshot = (yield* runtime.snapshot).canonical
    const leafProgram = snapshot.atoms.find(a => a.key.atomUid === "program:leafAlt")!
    const leafOffer = snapshot.atoms.find(a => a.key.atomUid === "offer:leaf-alt")!
    const priorOf = (target: CanonicalAtomV2Key) => ({ referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE,
      role: HSWM_SUPERSEDES_REFERENCE_ROLE, target })
    const nextRelation = key("relation:leafAlt", 1)
    const nextProgram = atom("program:leafAlt", HSWM_SEMANTIC_PROGRAM_KIND, leafProgram.content, [
      { referenceType: HSWM_SEMANTIC_PROGRAM_TARGET_REFERENCE, role: "a", target: nextRelation }, priorOf(leafProgram.key)
    ], 1)
    const nextOffer = atom("offer:leaf-alt", SEMANTIC_COALITION_OFFER_KIND, leafOffer.content, [
      { referenceType: SEMANTIC_COALITION_BINDING, role: "context", target: key("context") },
      { referenceType: SEMANTIC_COALITION_BINDING, role: "member", target: nextProgram.key }, priorOf(leafOffer.key)
    ], 1)
    yield* submit(runtime, [nextProgram, nextOffer], "rebind:learned-coalition-member", [nextRelation, key("context"), leafProgram.key, leafOffer.key])
    const reformed = yield* prepareSemanticCoalition(runtime, form(2, 9))
    if (reformed.status !== "FORMED") throw new Error("Expected learned member to be available after exact rebinding")
    expect(reformed.receipt.selected[1]).toEqual(nextOffer.key)
    yield* runtime.submit(reformed.candidate)
    return { outcomeSha256: outcome.outcomeContent.sha256, nextRelation, failedComparison,
      learnedCommit: admitted.receipt, originalTraceSha256: leaf.trace.traceSha256 }
  }).pipe(Effect.provide(layer(root)))))
  return learned.pipe(Effect.flatMap(({ outcomeSha256, nextRelation, failedComparison, learnedCommit, originalTraceSha256 }) =>
    Effect.gen(function* () {
    const { http: _fixtureHttp, ...dispatchInput } = input
    const claimDirectory = join(root, "formed-continuation-claims")
    mkdirSync(claimDirectory, { mode: 0o700 })
    const child = `
import { Socket } from "node:net";
import { Effect, Either } from "./node_modules/effect/dist/esm/index.js";
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "./dist/canonical-atom-v2-durable-runtime.js";
import { ComposedSemanticProgramFailure, continueScopedComposedSemanticProgram,
  describeComposedSemanticProgramScope, runScopedComposedSemanticProgram } from "./dist/canonical-atom-v2-semantic-program-runtime.js";
import { makeFileComposedContinuationClaim } from "./dist/canonical-atom-v2-composed-continuation-claim.js";
import { NodePosixServicesLive } from "./dist/effect-posix-services.js";
Socket.prototype.connect = () => { throw Error("Network disabled for replay"); };
globalThis.fetch = () => { throw Error("Network disabled for replay"); };
const config = JSON.parse(process.argv[1]);
const work = Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime;
  const opening = yield* runtime.snapshot;
  const revision = opening.canonical.revision;
  let reads;
  const calls = [];
  const posted = [];
  const received = [];
  const meter = body => Math.ceil(body.byteLength / 64);
  const tokenBudget = { meterId: "fixture-byte-block-v1", maximumTokens: 20000, countInputTokens: body => Effect.succeed(meter(body)) };
  const http = { postJson: request => Effect.sync(() => {
    const text = Buffer.from(request.body).toString("utf8");
    if (config.captureWitness) posted.push(text);
    const wire = JSON.parse(text);
    const { frame } = JSON.parse(wire.messages[0].content);
    const event = JSON.parse(frame.event);
    calls.push({ leaf: event.stepEvent, reservation: meter(request.body) + wire.max_tokens });
    if (event.stepEvent === "leafAlt") {
      reads = { relation: frame.relation.key, outcome: frame.relation.semantic.outcome?.sha256,
        observed: frame.priorEvidence?.observed, source: frame.roles.find(role => role.role === "evidence")?.contentSha256,
        sourceRoles: frame.roles.filter(role => role.key.atomUid === "source:leafAlt").map(role => [role.role, role.contentSha256]) };
    }
    const prediction = event.stepEvent === "leafAlt" && reads?.observed === "invalid" &&
      frame.relation.semantic.semanticText.endsWith(config.learnedRule) ? "invalid" : "valid";
    const response = JSON.stringify({choices:[{message:{content:JSON.stringify({prediction, uncertainty:"scripted replay"})}}]});
    if (config.captureWitness) received.push(response);
    return Buffer.from(response);
  })};
  const input = { ...config.input, http };
  const planned = yield* describeComposedSemanticProgramScope(input);
  const grants = planned.scope.leaves.flatMap(leaf => leaf.owners.map(owner => ({
    owner, path: leaf.path, maximumOutputTokens: leaf.requestedOutputTokens
  })));
  const scoped = { ...input, authorization: { scopeSha256: planned.scopeSha256, grants }, tokenBudget };
  const capture = () => config.captureWitness
    ? { posted, received, journalHead: opening.journalHead, scopeBody: JSON.stringify(planned.scope), authorization: scoped.authorization }
    : {};
  if (!config.receipt) {
    const stopped = yield* Effect.either(runScopedComposedSemanticProgram({ ...scoped,
      revalidateLeaf: ({leaf}) => Effect.succeed(leaf.path[0] !== "copy") }));
    if (Either.isRight(stopped) || !(stopped.left instanceof ComposedSemanticProgramFailure) || !stopped.left.receipt) {
      throw Error("Expected an interruption before transport with a durable failure receipt");
    }
    return { status: "INTERRUPTED", pid: process.pid, root: stopped.left.record.root.key, reads, calls,
      receipt: stopped.left.receipt, record: stopped.left.record, scopeSha256: planned.scopeSha256,
      ...capture(), canonicalUnchanged: revision === (yield* runtime.snapshot).canonical.revision };
  }
  const claimContinuation = yield* makeFileComposedContinuationClaim(config.claimDirectory);
  const continued = yield* Effect.either(continueScopedComposedSemanticProgram({ ...scoped,
    priorFailureReceipt: config.receipt, claimContinuation }));
  if (Either.isLeft(continued)) return { status: "REFUSED", pid: process.pid, error: continued.left.code, calls };
  const result = continued.right;
  return { status: "COMPLETED", pid: process.pid, root: result.root.key, reads, calls, continuedFrom: result.continuedFrom,
    canonicalUnchanged: revision === (yield* runtime.snapshot).canonical.revision, tokenBudget: result.tokenBudget,
    traces: result.traces.map(row => row.trace.traceContent), predictions: result.traces.map(row => row.trace.prediction),
    ...capture(), ...(config.captureWitness ? { witness: { root: result.root, traces: result.traces } } : {}) };
});
const layer = makeCanonicalAtomV2DurableRuntimeFileLayer(config.root, "journal:semantic-program:test", Uint8Array.from(config.schema), config.grants);
console.log(JSON.stringify(await Effect.runPromise(work.pipe(Effect.provide(layer), Effect.provide(NodePosixServicesLive)))));
`
    const exec = promisify(execFile)
    const runChild = (receipt?: CanonicalAtomV2["content"]) => exec(process.execPath,
      ["--input-type=module", "--eval", child, JSON.stringify({
        root, input: dispatchInput, schema: [...schemaBytes.right], grants: grants(), learnedRule, claimDirectory, receipt, captureWitness
      })], { cwd: resolve(import.meta.dirname, "../../src/hswm/effect-runtime"), encoding: "utf8", timeout: 10000 })
      .then(({ stdout }) => JSON.parse(stdout))
    const stopped = yield* Effect.promise(() => runChild())
    expect(stopped.pid).not.toBe(process.pid)
    expect(stopped).toMatchObject({ status: "INTERRUPTED", root: form(2, 9).target.key,
      reads: { relation: nextRelation, outcome: outcomeSha256, observed: "invalid", source: sourceSha256, sourceRoles: expectedSourceRoles },
      record: { failedLeaf: { path: ["copy", "a"], transport: "NOT_HANDED_TO_TRANSPORT" } }, canonicalUnchanged: true })
    expect(stopped.calls.map((item: { leaf: string }) => item.leaf)).toEqual(["shared", "leafAlt"])
    expect(stopped.record.completed).toHaveLength(2)
    const responses = yield* Effect.promise(() => Promise.all([runChild(stopped.receipt), runChild(stopped.receipt)]))
    expect(new Set([process.pid, stopped.pid, ...responses.map(response => response.pid)]).size).toBe(4)
    const resumed = responses.find(response => response.status === "COMPLETED")
    const refused = responses.find(response => response.status === "REFUSED")
    expect(refused).toMatchObject({ status: "REFUSED", error: "COMPOSITION_CONTINUATION_REFUSED", calls: [] })
    expect(resumed).toMatchObject({ status: "COMPLETED", root: form(2, 9).target.key, continuedFrom: stopped.receipt.sha256,
      predictions: ["valid", "invalid", "valid"], canonicalUnchanged: true })
    expect(resumed.reads).toBeUndefined()
    expect(resumed.calls.map((item: { leaf: string }) => item.leaf)).toEqual(["checker"])
    expect(resumed.traces.slice(0, 2)).toEqual(stopped.record.completed.map((item: { traceContent: unknown }) => item.traceContent))
    expect(resumed.tokenBudget.reservations.slice(0, 2)).toEqual(stopped.record.tokenBudget.reservations)
    expect(resumed.tokenBudget.reservedTokens).toBe(stopped.record.tokenBudget.reservedTokens + resumed.calls[0].reservation)
    expect(JSON.parse(readFileSync(join(claimDirectory, stopped.receipt.sha256 + ".json"), "utf8"))).toEqual({
      contract: "hswm-composed-continuation-claim/v1", scopeSha256: stopped.scopeSha256, receipt: stopped.receipt
    })
    const duplicate = yield* Effect.promise(() => runChild(stopped.receipt))
    expect(duplicate).toMatchObject({ status: "REFUSED", error: "COMPOSITION_CONTINUATION_REFUSED", calls: [] })
    expect(readFileSync(files.leafAlt)).toEqual(sourceBytes)
    const independentVerdict = syntaxCheck("leafAlt")
    const independentExitCode = nodeChecks.at(-1)![1]
    expect(independentVerdict).toBe(resumed.predictions[1])
    if (process.env["HSWM_REPEAT_ROLE_EVIDENCE"] === "1") {
      console.log(JSON.stringify({ evidence: "REPEATED_SOURCE_ROLES_LEARNING", sourceRoles: stopped.reads.sourceRoles,
        readKeys: learnedCommit.commit.receipt.readSet, outcomeSha256, learnedRelation: nextRelation,
        otherOwnerDenied: "OWNER_DENIED", resumedCalls: resumed.calls.map((item: { leaf: string }) => item.leaf),
        resumedPredictions: resumed.predictions, independentExitCode, modelCalls: 0 }))
    }
    const runtime = yield* CanonicalAtomV2DurableRuntime
    if (captureWitness) {
      const raw = yield* rawComposedWitness(runtime, resumed.witness,
        [...stopped.posted, ...resumed.posted].map((body: string) => encoder.encode(body)), input.inputEvent)
      const verified = invokeRawComposed(raw)
      expect(verified.status, verified.stderr).toBe(0)
      expect(JSON.parse(verified.stdout)).toEqual({ contract: raw.contract, accepted: true, planned: 3, observed: 3 })

      expect(resumed.journalHead).toEqual(stopped.journalHead)
      const journal = yield* journalComposedWitness(runtime, raw, stopped.journalHead)
      const journalVerdict = invokeRawComposedText(JSON.stringify(journal), schemaContent.right.binding.content.sha256,
        stopped.journalHead.sha256)
      expect(journalVerdict.status, journalVerdict.stderr).toBe(0)
      expect(JSON.parse(journalVerdict.stdout)).toEqual({ contract: journal.contract, accepted: true, planned: 3, observed: 3 })

      const replay = yield* replayComposedWitness(root, runtime, journal)
      const replayVerdict = invokeRawComposedText(JSON.stringify(replay), schemaContent.right.binding.content.sha256,
        stopped.journalHead.sha256, true)
      expect(replayVerdict.status, replayVerdict.stderr).toBe(0)
      expect(JSON.parse(replayVerdict.stdout)).toEqual({ contract: replay.contract, accepted: true, planned: 3, observed: 3 })

      const grantSource = grantEvidenceFor(replay, grants())
      const authorized = grantWitnessFor(replay, grantSource)
      const verifyGranted = (value: ReturnType<typeof grantWitnessFor>) => invokeRawComposedText(JSON.stringify(value.witness),
        schemaContent.right.binding.content.sha256, stopped.journalHead.sha256, true, value.digest)
      const grantVerdict = verifyGranted(authorized)
      expect(grantVerdict.status, grantVerdict.stderr).toBe(0)
      expect(JSON.parse(grantVerdict.stdout)).toEqual({ contract: authorized.witness.contract, accepted: true, planned: 3, observed: 3 })

      const commitInputs = grantSource.transitions.map((_, index) => referenceGrantInput(replay, index))
      const mixedOwner = commitInputs.findIndex(input => new Set(input.command.writes.map(atom => atom.responsibilityOwner)).size > 1)
      expect(mixedOwner).toBeGreaterThanOrEqual(0)
      const onlyOneOwner = [{ ...grants()[0]!, allowedWriteOwners: [owner] }]
      expect(canonicalAtomV2ReferenceGrantDecision(schemaContent.right.binding.content.sha256, onlyOneOwner, commitInputs[mixedOwner]!)).toBe("OWNER_DENIED")
      const mixedDenied = verifyGranted(grantWitnessFor(replay, { ...grantSource,
        transitions: grantSource.transitions.map((row, index) => index === mixedOwner ? { ...row, grants: onlyOneOwner } : row) }))
      expect(mixedDenied.status).toBe(2)
      expect(mixedDenied.stderr).toContain("grant evidence does not authorize each exact replay commit")

      const learnedIndex = raw.observed.findIndex(observation => observation.path[0] === "leaf")
      const learnedObservation = raw.observed[learnedIndex]!
      const frame = (JSON.parse(learnedObservation.storedRequest) as { frame: SemanticReadFrame }).frame
      expect(frame.relation.key).toEqual(nextRelation)
      expect(frame.priorEvidence).toMatchObject({ prediction: "valid", observed: "invalid" })
      const semantic = frame.relation.semantic
      expect(semantic.outcome?.sha256).toBe(outcomeSha256)
      expect(semantic.trace?.sha256).toBe(originalTraceSha256)
      expect(yield* runtime.history).toContainEqual(learnedCommit)
      expect(replay.journalReplay.records.some(record => record.descriptor.sha256 === learnedCommit.record.sha256)).toBe(true)
      expect(resumed.scopeBody).toBe(stopped.scopeBody)
      expect(resumed.authorization).toEqual(stopped.authorization)
      const allReceived: readonly string[] = [...stopped.received, ...resumed.received]
      expect(allReceived).toHaveLength(raw.observed.length)
      const executed = resumed.witness as Pick<ComposedSemanticProgramExecution, "root" | "traces">
      const compared = yield* stageLlmSemanticOutcome(runtime, executed.traces[learnedIndex]!.trace, independentVerdict,
        "node:--check:sha256:" + sourceSha256)
      const { source, witnessed } = yield* transportWitnessFor(runtime, raw, executed, authorized, {
        scopeBody: stopped.scopeBody, authorization: stopped.authorization, received: allReceived
      }, cell, { sourceSha256, exitCode: independentExitCode, outcome: compared, leafIndex: learnedIndex })
      const transportResponses = witnessed.transportResponses
      const hash = transportHash
      const runTransport = (wire: typeof witnessed, pin = hash(witnessed.transportEvidence)) =>
        invokeRawComposedText(JSON.stringify(wire), schemaContent.right.binding.content.sha256,
          stopped.journalHead.sha256, true, authorized.digest, pin)
      const transport = runTransport(witnessed)
      expect(transport.status, transport.stderr).toBe(0)
      const verifiedTransport = JSON.parse(transport.stdout) as { nodeComparison: NodeComparison }
      expect(verifiedTransport).toEqual({ contract: witnessed.contract, accepted: true, planned: 3, observed: 3,
        nodeComparison: { path: learnedObservation.path, traceSha256: executed.traces[learnedIndex]!.trace.traceSha256,
          sourceSha256, outcomeSha256: compared.outcomeContent.sha256, prediction: "invalid", observed: "invalid", agrees: true } })
      expect(failedComparison).toBeDefined()
      expect(verifiedTransport.nodeComparison.sourceSha256).toBe(failedComparison!.sourceSha256)
      expect(verifiedTransport.nodeComparison.traceSha256).not.toBe(failedComparison!.traceSha256)
      expect(verifiedTransport.nodeComparison.outcomeSha256).not.toBe(failedComparison!.outcomeSha256)
      const downgrade = invokeRawComposedText(JSON.stringify(authorized.witness), schemaContent.right.binding.content.sha256,
        stopped.journalHead.sha256, true, authorized.digest, hash(witnessed.transportEvidence))
      expect(downgrade.status).toBe(2)
      expect(downgrade.stderr).toContain("expected transport-bound raw witness")

      const reject = (wire: typeof witnessed, detail: string, pin?: string) => {
        const result = runTransport(wire, pin)
        expect(result.status, result.stderr).toBe(2)
        expect(result.stderr).toContain(detail)
      }
      const repin = (changed: typeof source, detail: string, additions: Partial<typeof witnessed> = {}) => {
        const body = JSON.stringify(changed)
        reject({ ...witnessed, ...additions, transportEvidence: body }, detail, hash(body))
      }
      const switched = transportResponses.map((item, index) => index === learnedIndex
        ? { ...item, received: transportResponses[0]!.received } : item)
      reject({ ...witnessed, transportResponses: switched }, "captured response differs from the independently pinned wire digest")
      const switchedEvidence = { ...source, leaves: source.leaves.map((row, index) => index === learnedIndex
        ? { ...row, wireResponseSha256: hash(switched[index]!.received) } : row) }
      repin(switchedEvidence, "captured response differs from stored response bytes", { transportResponses: switched })
      repin(switchedEvidence, "response bytes differ from the trace response descriptor", {
        transportResponses: transportResponses.map((item, index) => index === learnedIndex ? transportResponses[0]! : item)
      })
      repin({ ...source, authorization: { ...source.authorization, grants: source.authorization.grants.slice(1) } },
        "transport scope lacks an owner, path, or output grant")
      repin({ ...source, authorization: { ...source.authorization, grants: source.authorization.grants.map((grant, index) =>
        index === 0 ? { ...grant, maximumOutputTokens: 1 } : grant) } }, "transport scope lacks an owner, path, or output grant")
      repin({ ...source, nodeObservation: { ...source.nodeObservation, exitCode: 0 } },
        "stored outcome differs from the independent Node result or exact trace")
      const historicalOutcome = raw.objects.find(item => item.descriptor.sha256 === outcomeSha256)!
      repin({ ...source, nodeObservation: { ...source.nodeObservation, outcomeSha256 } },
        "stored outcome differs from the independent Node result or exact trace", { observedOutcome: historicalOutcome })

      const traceSha256 = semantic.trace!.sha256
      const prior = frame.priorEvidence!
      const changeLearned = (update: (frame: SemanticReadFrame) => SemanticReadFrame) =>
        raw.observed.map((item, index) => index === learnedIndex ? changeFrame(item, update) : item)
      const forgedPrior = { ...raw, observed: changeLearned(current => ({
        ...current, priorEvidence: { ...prior, observed: "valid" }
      })) }
      const missingTrace = { ...raw, objects: raw.objects.filter(item => item.descriptor.sha256 !== traceSha256) }
      const missingOutcome = { ...raw, objects: raw.objects.filter(item => item.descriptor.sha256 !== outcomeSha256) }

      // Give the foreign outcome and the modified relation valid CAS descriptors.
      // The embedded trace ID still needs to match the trace named by the relation.
      const state = (yield* runtime.snapshot).canonical
      const relation = state.atoms.find(atom => canonicalAtomV2KeyId(atom.key) === canonicalAtomV2KeyId(nextRelation))!
      const outcome = raw.objects.find(item => item.descriptor.sha256 === outcomeSha256)!
      const content = (descriptor: CanonicalAtomV2["content"], body: string) => ({
        descriptor: { ...descriptor, byteLength: encoder.encode(body).byteLength,
          sha256: createHash("sha256").update(body).digest("hex") }, body
      })
      const foreignTrace = "0".repeat(64)
      expect(traceSha256).not.toBe(foreignTrace)
      const foreignOutcome = content(outcome.descriptor, JSON.stringify({ ...JSON.parse(outcome.body), traceSha256: foreignTrace }))
      const changedSemantic = { ...semantic, outcome: { ...semantic.outcome!, ...foreignOutcome.descriptor } }
      const changedRelation = content(relation.content, JSON.stringify(changedSemantic))
      const foreignPair = { ...raw,
        graph: JSON.stringify({ ...state, atoms: state.atoms.map(atom =>
          atom === relation ? { ...atom, content: changedRelation.descriptor } : atom) }),
        objects: [...raw.objects, foreignOutcome, changedRelation],
        observed: changeLearned(current => ({ ...current, relation: { ...current.relation, semantic: changedSemantic } }))
      }
      for (const [witness, detail] of [
        [forgedPrior, "posted prior evidence differs from the stored trace and outcome"],
        [missingTrace, "graph object is missing or duplicated"],
        [missingOutcome, "graph object is missing or duplicated"],
        [foreignPair, "prior trace and outcome are not bound"]
      ] as const) {
        const verdict = invokeRawComposed(witness)
        expect(verdict.status, verdict.stderr).toBe(2)
        expect(verdict.stderr).toContain(detail)
      }
    }
    const checker = (yield* runtime.snapshot).canonical.atoms.find(a => a.key.atomUid === "program:checker")!
    const advanced = { ...atom("program:checker", HSWM_SEMANTIC_PROGRAM_KIND, checker.content, [
      { referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: checker.key }, ...checker.references
    ], 1), responsibilityOwner: checker.responsibilityOwner }
    yield* submit(runtime, [advanced], "change:member-revision", [checker.key, key("relation:a")])
    expect(yield* prepareSemanticCoalition(runtime, form(3, 9))).toMatchObject({ status: "HELD", missingRoles: ["copy"] })
    const oldComposition = yield* Effect.either(describeComposedSemanticProgramScope(input))
    expect(Either.isLeft(oldComposition) && "code" in oldComposition.left && oldComposition.left.code).toBe("TARGET_NOT_CURRENT")
    expect(dispatches).toBe(6)
    expect(nodeChecks).toEqual([["groupAlt", 0], ["shared", 0], ["checker", 0], ["shared", 0], ["checker", 0], ["leafAlt", 1], ["leafAlt", 1]])
  }).pipe(Effect.provide(layer(root)))))
}).pipe(Effect.provide(noSubprocess)), 60000)
