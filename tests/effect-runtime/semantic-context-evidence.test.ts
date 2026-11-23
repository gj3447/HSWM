import { Cause, Effect, Either, Exit } from "effect"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { mkdtempSync, rmSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { evidenceActionUncertaintyFormat, predictionResponseFormat } from "../../src/hswm/effect-runtime/src/adaptive-output-domain.js"
import { CanonicalAtomV2DurableRuntime, CanonicalAtomV2DurableRuntimeError, makeCanonicalAtomV2DurableRuntimeFileLayer, makeCanonicalAtomV2DurableRuntimeMemoryLayerForTest } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-runtime.js"
import { AdaptiveExecutorError, NativeAdaptiveHttpClient } from "../../src/hswm/effect-runtime/src/adaptive-executor.js"
import { canonicalAtomV2SchemaContentBytes, decodeCanonicalAtomV2SchemaContent } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-content-bound.js"
import { contextHash } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"
import { inspectEvidenceAction, validateEvidenceNavigation, type EvidenceStep } from "../../src/hswm/effect-runtime/src/semantic-context-evidence-domain.js"
import { EvidenceTraversalTransportError, executeEvidenceTraversal, type EvidenceTraversalResume } from "../../src/hswm/effect-runtime/src/semantic-context-evidence-runtime.js"
import { evidenceExampleSchema, evidenceExampleKey, evidenceExampleStep, evidenceExampleTarget, evidenceExampleConfig, seedEvidenceExample, type EvidenceExampleNode } from "../../src/hswm/effect-runtime/src/semantic-context-evidence-example.js"
import { prepareActivationLearning } from "../../src/hswm/effect-runtime/src/semantic-context-activation-runtime.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/src/semantic-context-runtime.js"
import type { EvidenceAction } from "../../src/hswm/effect-runtime/src/semantic-context-evidence-domain.js"
import { executeActivationLoop, type ActivationLoopPorts, type ActivationProposal } from "../../src/hswm/effect-runtime/src/semantic-context-loop-runtime.js"
import { makeLocalActivationPermitAdmission } from "../../src/hswm/effect-runtime/src/semantic-context-permit-admission.js"
import { makeEphemeralLocalPermitIssuer, makeLocalPermitVerifierContext } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-local-permit-commit.js"
import { verifyCanonicalPermitEnvelopeAgainstCallerSuppliedContext } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-permit-envelope.js"
import { unwrap } from "./semantic-context-fixture.js"
import { BoundedSubprocess } from "../../src/hswm/effect-runtime/src/effect-bounded-subprocess.js"
import { NodePosixServicesLive } from "../../src/hswm/effect-runtime/src/effect-posix-services.js"

type Runtime = CanonicalAtomV2DurableRuntime["Type"]
const definitions = [
  { id: "root", ancestors: [], source: "Luma was made by Iven.", next: ["bridge", "decoy"] },
  { id: "bridge", ancestors: ["root"], source: "Iven uses Sola port.", next: ["leaf"] },
  { id: "leaf", ancestors: ["root", "bridge"], source: "Sola port's marker is cyan.", next: [] },
  { id: "decoy", ancestors: ["root"], source: "UNVISITED_SECRET_SENTINEL: Varo uses a magenta marker.", next: [] }
]
const nodes: ReadonlyArray<EvidenceExampleNode> = definitions.map(d => {
  const edges = d.next.map((next, i) => ({ id: i === 0 ? "left" as const : "right" as const, link: `${d.id}_${next}`,
    resource: next, enteredRole: "from", exitedRole: "to", next }))
  return { ...d, edges, navigation: { schema: "usl-agent-context/v1", namespace: "test", planDigest: `sha256:${"a".repeat(64)}`, focus: d.id,
    meanings: [{ name: "next", description: "Local navigation, not factual support", roles: [{ name: "from", kind: "any" }, { name: "to", kind: "any" }, { name: "scope", kind: "any" }] }],
    links: edges.map(e => ({ name: e.link, meaning: "next", participants: [{ role: "from", resource: d.id }, { role: "to", resource: e.next }, { role: "scope", resource: "boundary" }] })),
    paths: edges.map(e => ({ resource: e.next, steps: [{ link: e.link, meaning: "next", from: d.id, to: e.next, enteredRole: "from", exitedRole: "to" }] })),
    resources: [], routes: null, target: null, coverage: { complete: true },
    interpretation: { traversal: "ROLE_INCIDENCE", declarationStatus: "DECLARED", semanticTruth: "NOT_EVALUATED", reachability: "NOT_OBSERVED", execution: "NOT_PLANNED" }
  } }
})
const rootNode = nodes[0]!
const step = evidenceExampleStep(rootNode)
const source = { sourceId: "root", sha256: "a".repeat(64), text: rootNode.source }
const answer = (sourceId = "root", quote = source.text): EvidenceAction => ({ action: "ANSWER", answer: "Iven", citations: [{ sourceId, quote }] })
describe("typed local actions and source integrity", () => {
  it("rejects foreign edges, extra fields, invalid JSON and unvisited/fabricated citations", () => {
    for (const raw of ["not json", JSON.stringify({ action: "FOLLOW", edgeId: "not-local" }),
      JSON.stringify({ action: "FOLLOW", edgeId: "left", permission: "write" }), JSON.stringify(answer("unvisited")),
      JSON.stringify(answer("root", "Luma was made by Varo.")), JSON.stringify(answer("root", " "))]) {
      expect(Either.isLeft(inspectEvidenceAction(raw, step, [source]))).toBe(true)
    }
    expect(unwrap(inspectEvidenceAction(JSON.stringify(answer()), step, [source])).grounding).toBe("EXACT_QUOTE_INTEGRITY_ONLY")
    // A real quote can accompany a false conclusion: integrity must not claim entailment.
    expect(unwrap(inspectEvidenceAction(JSON.stringify({ ...answer(), answer: "Varo" }), step, [source])).grounding).toBe("EXACT_QUOTE_INTEGRITY_ONLY")
  })
  it("preserves n-ary roles and rejects reversed or missing USL witnesses", () => {
    expect(Either.isRight(validateEvidenceNavigation(rootNode.navigation, step))).toBe(true)
    expect(Either.isLeft(validateEvidenceNavigation(rootNode.navigation, { ...step, edges: step.edges.map(e => ({ ...e, enteredRole: "to", exitedRole: "from" })) }))).toBe(true)
    const omitted = JSON.parse(JSON.stringify(rootNode.navigation))
    omitted.links[0].participants.pop()
    expect(Either.isLeft(validateEvidenceNavigation(omitted, step))).toBe(true)
    const noWitness = JSON.parse(JSON.stringify(rootNode.navigation)); noWitness.paths = []
    expect(Either.isLeft(validateEvidenceNavigation(noWitness, step))).toBe(true)
  })
})
const schemaBytes = unwrap(canonicalAtomV2SchemaContentBytes(evidenceExampleSchema))
const schemaHash = unwrap(decodeCanonicalAtomV2SchemaContent(schemaBytes)).binding.content.sha256
const grants = [{
  authorizationRef: "traversal-example", schemaVersion: evidenceExampleSchema.schemaVersion, schemaContentSha256: schemaHash, scopes: ["isolated-example"]
}]
const layer = () => makeCanonicalAtomV2DurableRuntimeMemoryLayerForTest("evidence-test", schemaBytes, grants)
const fixture = <A, E>(work: (runtime: Runtime) => Effect.Effect<A, E, BoundedSubprocess>, transform?: (step: EvidenceStep, node: EvidenceExampleNode) => EvidenceStep) => Effect.runPromise(
  Effect.gen(function* () { const runtime = yield* CanonicalAtomV2DurableRuntime; yield* seedEvidenceExample(runtime, nodes, transform); return yield* work(runtime) })
    .pipe(Effect.provide(layer()), Effect.provideService(BoundedSubprocess, { observe: () => Effect.die("Memory-only test must not start a process") })))
const request = (mode: "TRAIN" | "AUDIT" = "TRAIN") => ({ entry: evidenceExampleKey("step:root"), question: "What is the marker color at the port used by Luma's maker?",
  mode, maximumHops: 4, maximumEvidenceBytes: 4096, maximumWireBytes: 262144,
  cell: { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NOT_PROVIDER", max_tokens: 256 } })
const scripted = (runtime: Runtime, calls: string[] = [], choose?: (id: string) => unknown) => ({
  http: { postJson: (call: { readonly body: Uint8Array }) => Effect.sync(() => {
    const raw = new TextDecoder().decode(call.body); calls.push(raw)
    const payload = JSON.parse(JSON.parse(raw).messages[0].content.split("\n")[1])
    const id = payload.frames.at(-1).relation.key.atomUid.split(":")[1] as string
    const action = choose ? choose(id) : id === "leaf" ? { action: "ANSWER", answer: "cyan", citations: definitions.slice(0, 3).map(d => ({ sourceId: d.id, quote: d.source })) } : { action: "FOLLOW", edgeId: "left" }
    return new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction: JSON.stringify(action), uncertainty: "scripted" }) } }] }))
  }) },
  features: (plan: { spec: { event: string } }, s: EvidenceStep) => Effect.succeed({ encoderRevision: evidenceExampleConfig.encoderRevision,
    eventSha256: contextHash(plan.spec.event), values: [1, 0.1, JSON.parse(plan.spec.event).hop / 8, s.edges.length / 8] }),
  target: (key: { atomUid: string; revisionId: number }) => evidenceExampleTarget(key.atomUid, key.revisionId + 1),
  admit: (p: Parameters<ActivationLoopPorts<never, never>["admit"]>[0]) => runtime.submit(p.candidate),
  evaluate: () => Effect.succeed({ reward: 1, observed: "Scripted deliberately permissive evaluator", source: "SCRIPTED_TEST_ONLY", continue: true })
})
it("chooses each next step from model output, carries source roles, learns native W and rejects duplicate feedback", () => fixture(runtime => Effect.gen(function* () {
  const before = (yield* runtime.snapshot).canonical.atoms.filter(a => a.kind === "semantic_context_policy")
  const calls: string[] = [], reads: string[] = []
  const tracked = { ...runtime, readContent: (c: Parameters<Runtime["readContent"]>[0]) => { reads.push(c.sha256); return runtime.readContent(c) } }
  const result = yield* executeEvidenceTraversal(tracked, request(), scripted(tracked, calls))
  expect(result.status).toBe("ANSWERED"); expect(result.answer).toBe("cyan")
  expect(result.hops.map(h => h.stepKey.atomUid)).toEqual(["step:root", "step:bridge", "step:leaf"])
  expect(result.hops.every(h => h.result.status === "UPDATED")).toBe(true)
  expect(calls.every(c => !c.includes("UNVISITED_SECRET_SENTINEL"))).toBe(true)
  const decoy = (yield* runtime.snapshot).canonical.atoms.find(a => a.key.atomUid === "source:decoy")!
  expect(reads).not.toContain(decoy.content.sha256)
  for (const h of result.hops) expect(h.result.readback?.atom.content.sha256).not.toBe(before.find(a => a.key.atomUid === h.result.readback?.atom.key.atomUid)?.content.sha256)
  const first = result.hops[0]!, plan = yield* prepareSemanticContext(runtime, { ...step.spec, event: first.result.execution.assembly!.payload.event })
  const duplicate = yield* Effect.either(prepareActivationLearning(runtime, plan, { traceContent: first.result.execution.trace!.traceContent,
    reward: first.result.assessment.reward, observed: first.result.assessment.observed, source: first.result.assessment.source }, evidenceExampleTarget(step.policyUid, 2)))
  expect(Either.isLeft(duplicate)).toBe(true)
  const revision = (yield* runtime.snapshot).canonical.revision
  const audit = yield* executeEvidenceTraversal(runtime, request("AUDIT"), scripted(runtime))
  expect(audit.hops.every(h => h.result.execution.selection.policyKey.revisionId === 1)).toBe(true)
  expect((yield* runtime.snapshot).canonical.revision).toBe(revision)
})), 30000)
it("clamps fabricated citations to zero despite positive external reward", () => fixture(runtime => Effect.gen(function* () {
  const result = yield* executeEvidenceTraversal(runtime, request(), scripted(runtime, [], () => answer("decoy", "unread")))
  expect(result.status).toBe("INVALID_ACTION"); expect(result.hops[0]?.result.assessment.reward).toBe(0)
  expect(result.hops[0]?.result.execution.trace?.prediction).toContain("unread")
  expect(result.hops[0]?.result.readback?.atom.key.revisionId).toBe(1)
})), 30000)
it("holds insufficient evidence and does not manufacture a fact at hop/byte limits", () => fixture(runtime => Effect.gen(function* () {
  const calls: string[] = []
  const abstained = yield* executeEvidenceTraversal(runtime, request("AUDIT"), scripted(runtime, calls, () => ({ action: "ABSTAIN", reason: "missing source" })))
  expect(abstained.status).toBe("ABSTAINED")
  const hop = yield* executeEvidenceTraversal(runtime, { ...request("AUDIT"), maximumHops: 1 }, scripted(runtime))
  expect(hop.status).toBe("HOP_BUDGET"); expect(hop.answer).toBeNull()
  const bytes = yield* executeEvidenceTraversal(runtime, { ...request("AUDIT"), maximumEvidenceBytes: 1 }, scripted(runtime, calls))
  expect(bytes.status).toBe("EVIDENCE_BUDGET"); expect(calls).toHaveLength(1)
  const wire = yield* executeEvidenceTraversal(runtime, { ...request("AUDIT"), maximumWireBytes: 1 }, scripted(runtime, calls))
  expect(wire).toMatchObject({ status: "HELD", answer: null, wireBytes: 0,
    withheld: { reason: "WIRE_BUDGET", maximumWireBytes: 1, remainingWireBytes: 1, stepKey: request().entry } })
  expect(calls).toHaveLength(1)
  let failed = 0
  const transportFailure = yield* executeEvidenceTraversal(runtime, request("AUDIT"), {
    ...scripted(runtime), http: { postJson: () => Effect.sync(() => { failed++ }).pipe(Effect.zipRight(
      Effect.fail(new AdaptiveExecutorError({ code: "HTTP_FAILED", detail: "private detail excluded from receipts" })))) }
  }).pipe(Effect.either)
  expect(transportFailure).toMatchObject({ _tag: "Left", left: { code: "CONTEXT_EXECUTION_FAILED" } })
  expect(failed).toBe(1)
  if (Either.isRight(transportFailure) || !(transportFailure.left instanceof EvidenceTraversalTransportError)) {
    return yield* Effect.fail("Expected a typed transport failure with a receipt")
  }
  const raw = new TextDecoder().decode(yield* runtime.readContent(transportFailure.left.receiptContent))
  expect(raw).not.toContain("private detail excluded from receipts")
  expect(JSON.parse(raw)).toMatchObject({ status: "TRANSPORT_OUTCOME_UNKNOWN", hops: [],
    transport: { transportErrorCode: "HTTP_FAILED", response: null } })
})), 30000)

it("retains the completed TRAIN prefix when a real loopback request gets no response", () => Effect.runPromise(
  Effect.scoped(Effect.gen(function* () {
    const root = yield* Effect.acquireRelease(Effect.sync(() => mkdtempSync(join(tmpdir(), "hswm-evidence-no-response-"))),
      directory => Effect.sync(() => rmSync(directory, { recursive: true, force: true })))
    const received: Buffer[] = []
    const server = yield* Effect.acquireRelease(Effect.sync(() => createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on("data", (chunk: Buffer) => chunks.push(chunk))
      req.on("end", () => {
        received.push(Buffer.concat(chunks))
        if (received.length === 1) {
          res.setHeader("content-type", "application/json")
          res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            prediction: JSON.stringify({ action: "FOLLOW", edgeId: "left" }), uncertainty: "loopback fixture"
          }) } }] }))
          return
        }
        req.socket.destroy()
      })
    })), service => Effect.promise(() => new Promise<void>(resolve => {
      service.close(() => resolve())
      service.closeAllConnections()
    })))
    yield* Effect.tryPromise(() => once(server.listen(0, "127.0.0.1"), "listening"))
    const address = server.address()
    if (!address || typeof address === "string") return yield* Effect.fail("Expected a loopback port")
    const input = { ...request(), cell: { ...request().cell, base_url: `http://127.0.0.1:${address.port}/v1` } }
    const open = (writable: boolean) =>
      makeCanonicalAtomV2DurableRuntimeFileLayer(root, "evidence-loopback-no-response", schemaBytes, writable ? grants : [])
    const saved = yield* Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedEvidenceExample(runtime, nodes)
      const initial = yield* runtime.snapshot
      let evaluations = 0, admissions = 0
      const base = scripted(runtime)
      const completion = yield* executeEvidenceTraversal(runtime, input, { ...base, http: NativeAdaptiveHttpClient,
        evaluate: () => Effect.sync(() => { evaluations++ }).pipe(Effect.zipRight(base.evaluate())),
        admit: proposal => Effect.sync(() => { admissions++ }).pipe(Effect.zipRight(base.admit(proposal)))
      }).pipe(Effect.either)
      if (Either.isRight(completion) || !(completion.left instanceof EvidenceTraversalTransportError)) {
        return yield* Effect.fail("Expected the interrupted transport to produce a typed failure")
      }
      const current = yield* runtime.snapshot
      const history = yield* runtime.history
      expect(received).toHaveLength(2)
      expect(evaluations).toBe(1)
      expect(admissions).toBe(1)
      expect(current.canonical.revision).toBe(initial.canonical.revision + 1)
      expect(history.at(-1)?.commit.writeBindings.map(binding => binding.key)).toEqual([evidenceExampleKey("policy:root", 1)])
      return { receipt: completion.left.receiptContent, initial, current, evaluations, admissions }
    }).pipe(Effect.provide(open(true)))
    yield* Effect.gen(function* () {
      const reader = yield* CanonicalAtomV2DurableRuntime
      const record = JSON.parse(new TextDecoder().decode(yield* reader.readContent(saved.receipt)))
      const [completed, unanswered] = received
      if (!completed || !unanswered) return yield* Effect.fail("Expected both exact HTTP request bodies")
      const read = yield* reader.snapshot
      expect(read).toEqual(saved.current)
      expect(record).toMatchObject({ status: "TRANSPORT_OUTCOME_UNKNOWN", answer: null,
        wireBytes: completed.byteLength + unanswered.byteLength,
        transport: { reason: "TRANSPORT_OUTCOME_UNKNOWN", stepKey: evidenceExampleKey("step:bridge"),
          policyKey: evidenceExampleKey("policy:bridge"), wireBytesBeforeAttempt: completed.byteLength,
          maximumWireBytes: input.maximumWireBytes, transportErrorCode: "HTTP_FAILED", response: null } })
      expect(record.withheld).toBeUndefined()
      expect(record.hops).toHaveLength(1)
      expect(record.hops[0]).toMatchObject({ stepKey: input.entry, decision: { action: "FOLLOW", edgeId: "left" },
        policyBefore: evidenceExampleKey("policy:root"), policyAfter: evidenceExampleKey("policy:root", 1) })
      const trace = JSON.parse(new TextDecoder().decode(yield* reader.readContent(record.hops[0].trace)))
      expect(Buffer.from(yield* reader.readContent(trace.transport.request))).toEqual(completed)
      const attemptedBytes = yield* reader.readContent(record.transport.attemptedRequest)
      expect(Buffer.from(attemptedBytes)).toEqual(unanswered)
      const body = JSON.parse(new TextDecoder().decode(attemptedBytes))
      expect(body.messages[0].content).toContain("Iven uses Sola port.")
      const payload = JSON.parse(body.messages[0].content.split("\n")[1])
      const event = JSON.parse(payload.event)
      expect(event.previous).toBe(record.hops[0].trace.sha256)
      if (process.env["HSWM_TRANSPORT_OUTCOME_EVIDENCE"] === "1") {
        console.log(JSON.stringify({ evidence: "EVIDENCE_TRANSPORT_OUTCOME_UNKNOWN", initialRevision: saved.initial.canonical.revision,
          finalRevision: read.canonical.revision, wireBytes: record.wireBytes, acknowledgedBytes: completed.byteLength,
          unansweredBytes: unanswered.byteLength, attemptedRequestSha256: record.transport.attemptedRequest.sha256,
          receiptContent: saved.receipt, localHttpRequests: received.length, evaluations: saved.evaluations,
          admissions: saved.admissions, completedHops: record.hops.length, archiveReadback: true,
          providerCalls: 0 }))
      }
    }).pipe(Effect.provide(open(false)))
  })).pipe(Effect.provide(NodePosixServicesLive))
), 30000)

it("reopens the exact wire hold and its completed TRAIN prefix at a byte boundary", () => Effect.runPromise(
  Effect.acquireUseRelease(Effect.sync(() => mkdtempSync(join(tmpdir(), "hswm-evidence-wire-"))), root => Effect.gen(function* () {
    const open = (writable: boolean) => makeCanonicalAtomV2DurableRuntimeFileLayer(root, "evidence-wire-hold", schemaBytes, writable ? grants : [])
    const saved = yield* Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedEvidenceExample(runtime, nodes)
      const start = yield* runtime.snapshot
      const calls: string[] = []
      let evaluations = 0, admissions = 0
      const original = scripted(runtime, calls)
      const ports = { ...original,
        evaluate: () => Effect.sync(() => {
          evaluations++
          return { reward: 1, observed: "The first fixture action follows the registered bridge.",
            source: "SCRIPTED_ROUTE_ASSERTION", continue: true }
        }),
        admit: (proposal: Parameters<typeof original.admit>[0]) =>
          Effect.sync(() => { admissions++ }).pipe(Effect.zipRight(original.admit(proposal)))
      }
      const firstHold = yield* executeEvidenceTraversal(runtime, { ...request(), maximumWireBytes: 1 }, ports)
      if (firstHold.withheld?.reason !== "WIRE_BUDGET") return yield* Effect.fail("Expected a local hold before the first call")
      const maximumWireBytes = firstHold.withheld.attemptedRequest.byteLength
      expect(maximumWireBytes).toBeGreaterThan(1)
      expect(firstHold.hops).toHaveLength(0)
      expect(calls).toHaveLength(0)
      expect(evaluations).toBe(0)
      expect(admissions).toBe(0)
      expect(yield* runtime.snapshot).toEqual(start)
      const result = yield* executeEvidenceTraversal(runtime, { ...request(), maximumWireBytes }, ports)
      if (result.withheld?.reason !== "WIRE_BUDGET") return yield* Effect.fail("Expected the second request to be withheld")
      const completed = result.hops[0]?.result
      const trace = completed?.execution.trace
      const learned = completed?.readback?.atom
      if (!trace || !learned || !trace.transport) return yield* Effect.fail("Expected the exact completed first hop")
      expect(result).toMatchObject({ status: "HELD", answer: null, wireBytes: maximumWireBytes, withheld: {
        stepKey: evidenceExampleKey("step:bridge"), maximumWireBytes, remainingWireBytes: 0
      } })
      expect(result.hops.map(hop => hop.stepKey)).toEqual([request().entry])
      expect(result.visited.map(node => node.sourceId)).toEqual(["root", "bridge"])
      expect(calls).toHaveLength(1)
      expect(Buffer.byteLength(calls[0]!)).toBe(maximumWireBytes)
      expect(trace.transport.request.sha256).toBe(createHash("sha256").update(calls[0]!).digest("hex"))
      expect(evaluations).toBe(1)
      expect(admissions).toBe(1)
      const after = yield* runtime.snapshot
      expect(after.canonical.revision).toBe(start.canonical.revision + 1)
      return { startRevision: start.canonical.revision, after, learned, trace, maximumWireBytes,
        firstReceipt: firstHold.receiptContent, receipt: result.receiptContent, withheld: result.withheld,
        calls: calls.length, evaluations, admissions }
    }).pipe(Effect.provide(open(true)))
    yield* Effect.gen(function* () {
      const reader = yield* CanonicalAtomV2DurableRuntime
      expect(yield* reader.snapshot).toEqual(saved.after)
      const receipt = JSON.parse(new TextDecoder().decode(yield* reader.readContent(saved.receipt)))
      const first = JSON.parse(new TextDecoder().decode(yield* reader.readContent(saved.firstReceipt)))
      const heldBytes = yield* reader.readContent(saved.withheld.attemptedRequest)
      expect(receipt.withheld).toEqual(saved.withheld)
      expect(receipt.hops).toEqual([expect.objectContaining({ trace: saved.trace.traceContent, policyAfter: saved.learned.key })])
      expect(first).toMatchObject({ status: "HELD", wireBytes: 0, hops: [] })
      expect(JSON.parse(new TextDecoder().decode(heldBytes)).messages[0].content).toContain("Iven uses Sola port.")
      expect(createHash("sha256").update(heldBytes).digest("hex")).toBe(saved.withheld.attemptedRequest.sha256)
      expect(saved.after.canonical.atoms).toContainEqual(saved.learned)
      if (process.env["HSWM_WIRE_HOLD_EVIDENCE"] === "1") {
        console.log(JSON.stringify({ evidence: "EVIDENCE_WIRE_HOLD", initialRevision: saved.startRevision,
          finalRevision: saved.after.canonical.revision, chargedBytes: saved.maximumWireBytes,
          heldBytes: heldBytes.byteLength, heldStep: saved.withheld.stepKey.atomUid, heldWireSha256: saved.withheld.attemptedRequest.sha256,
          policyAfter: saved.learned.key, completedHops: receipt.hops.length, calls: saved.calls, evaluations: saved.evaluations,
          admissions: saved.admissions, refusedFirstCall: true }))
      }
    }).pipe(Effect.provide(open(false)))
  }), root => Effect.sync(() => rmSync(root, { recursive: true, force: true }))).pipe(Effect.provide(NodePosixServicesLive))
), 30000)
it("refuses loss of earlier required evidence before executing the next hop", () => fixture(runtime => Effect.gen(function* () {
  const calls: string[] = [], result = yield* Effect.either(executeEvidenceTraversal(runtime, request("AUDIT"), scripted(runtime, calls)))
  expect(Either.isLeft(result)).toBe(true); expect(calls).toHaveLength(1)
}), (s, n) => n.id === "bridge" ? { ...s, spec: { ...s.spec, mandatoryRelationUids: ["rule:bridge:required"] } } : s), 30000)
it("rejects a USL/native destination identity mismatch before the next model call", () => fixture(runtime => Effect.gen(function* () {
  const calls: string[] = [], result = yield* Effect.either(executeEvidenceTraversal(runtime, request("AUDIT"), scripted(runtime, calls)))
  expect(Either.isLeft(result)).toBe(true); expect(calls).toHaveLength(1)
}), (s, n) => n.id === "root" ? { ...s, edges: s.edges.map(e => e.id === "left" ? { ...e, next: evidenceExampleKey("step:decoy") } : e) } : s), 30000)
it("rejects uncounted candidate evidence before any provider call", () => fixture(runtime => Effect.gen(function* () {
  const calls: string[] = [], result = yield* Effect.either(executeEvidenceTraversal(runtime, request("AUDIT"), scripted(runtime, calls)))
  expect(Either.isLeft(result)).toBe(true); expect(calls).toHaveLength(0)
}), (s, n) => n.id === "root" ? { ...s, evidence: [] } : s), 30000)
it("rejects probability thresholds unsupported by the W selector before any call or update", () => fixture(runtime => Effect.gen(function* () {
  const calls: string[] = [], before = (yield* runtime.snapshot).canonical.revision
  const result = yield* Effect.either(executeEvidenceTraversal(runtime, request(), scripted(runtime, calls)))
  expect(Either.isLeft(result)).toBe(true); expect(calls).toHaveLength(0)
  expect((yield* runtime.snapshot).canonical.revision).toBe(before)
}), s => ({ ...s, spec: { ...s.spec, minimumConfidence: 1, minimumMargin: 1 } })), 30000)

it("binds the scoped local actions to each request and its complete native context", () => fixture(runtime => Effect.gen(function* () {
  const allowedResources = ["root", "bridge"]
  const follow = { action: "FOLLOW", edgeId: "left" }, abstain = { action: "ABSTAIN", reason: "no allowed continuation" }
  const options = [[JSON.stringify(follow), JSON.stringify(abstain)], [JSON.stringify(abstain)]]
  const calls: string[] = []
  const result = yield* executeEvidenceTraversal(runtime, { ...request("AUDIT"), allowedResources }, {
    ...scripted(runtime, calls, id => id === "root" ? follow : abstain),
    predictionOptions: (_plan, step) => Effect.succeed(step.resource === "root" ? options[0]! : options[1]!)
  })
  expect(result.status).toBe("ABSTAINED")
  expect(result.allowedResources).toEqual(allowedResources)
  expect(result.hops.map(hop => hop.stepKey.atomUid)).toEqual(["step:root", "step:bridge"])
  expect(result.visited.map(visit => visit.sourceId)).toEqual(allowedResources)
  for (const [index, hop] of result.hops.entries()) {
    const wire = JSON.parse(calls[index]!)
    const prompt = wire.messages[0].content as string
    const trace = hop.result.execution.trace!
    const captured = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(trace.requestContent)))
    expect(captured.presentation).toBe("evidence_action_compact")
    expect(captured.predictionOptions).toEqual(options[index])
    expect(captured.uncertaintyFormat).toBe(evidenceActionUncertaintyFormat)
    expect(captured.prompt).toBe(prompt)
    expect(wire.response_format).toEqual(predictionResponseFormat(options[index]!, evidenceActionUncertaintyFormat))
    expect(wire.response_format.json_schema.schema.properties.uncertainty).toEqual({ type: "string", minLength: 1, maxLength: 8192 })
    const { sourceContract, rolePool, ...view } = JSON.parse(prompt.split("\n")[1]!)
    const frames = view.frames.map((frame: { roles: number[] }) => ({
      ...frame, roles: frame.roles.map(index => rolePool[index])
    }))
    expect({ ...view, frames, contract: sourceContract }).toEqual(captured.assembly.payload)
    expect(JSON.parse(view.event).allowedResources).toEqual(allowedResources)
    const lines = prompt.split("\n"), scope = JSON.parse(lines[lines.indexOf("CURRENT EVIDENCE STEP") + 1]!)
    expect(scope).toEqual(index === 0
      ? { resource: "root", edges: [{ edgeId: "left", resource: "bridge" }] }
      : { resource: "bridge", edges: [] })
    expect(prompt).not.toContain("UNVISITED_SECRET_SENTINEL")
  }
})), 30000)

it("holds an excluded entry or follow before reading excluded evidence", () => fixture(runtime => Effect.gen(function* () {
  const before = (yield* runtime.snapshot).canonical
  const calls: string[] = [], reads: string[] = []
  const tracked = { ...runtime, readContent: (c: Parameters<Runtime["readContent"]>[0]) => { reads.push(c.sha256); return runtime.readContent(c) } }
  const scoped = { ...request("AUDIT"), allowedResources: ["root"] }
  const ports = scripted(tracked, calls, () => ({ action: "FOLLOW", edgeId: "right" }))
  const excluded = yield* executeEvidenceTraversal(tracked, { ...scoped, entry: evidenceExampleKey("step:decoy") }, ports)
  expect(excluded.hops).toHaveLength(0)
  expect(calls).toHaveLength(0)
  const followed = yield* executeEvidenceTraversal(tracked, scoped, ports)
  expect(followed.hops).toHaveLength(1)
  expect(followed.hops[0]?.rejection).toBe("RESOURCE_OUTSIDE_SCOPE")
  expect(followed.hops[0]?.result.assessment.reward).toBe(0)
  expect(calls).toHaveLength(1)
  for (const result of [excluded, followed]) {
    const receipt = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(result.receiptContent)))
    expect(receipt.status).toBe("HELD")
    expect(receipt.allowedResources).toEqual(["root"])
    expect(receipt.withheld).toEqual({ reason: "RESOURCE_OUTSIDE_SCOPE" })
  }
  expect(reads).not.toContain(before.atoms.find(atom => atom.key.atomUid === "source:decoy")!.content.sha256)
  expect((yield* runtime.snapshot).canonical.revision).toBe(before.revision)
})), 30000)

it("rejects conflicting or malformed scopes and prediction options before transport", () => fixture(runtime => Effect.gen(function* () {
  const calls: string[] = [], requested = request("AUDIT")
  const ports = scripted(runtime, calls)
  const duplicateScope = yield* Effect.either(executeEvidenceTraversal(runtime, { ...requested, allowedResources: ["root", "root"] }, ports))
  expect(Either.isLeft(duplicateScope)).toBe(true)
  const constrained = { ...requested, cell: { ...requested.cell, prediction_options: ["static"] }, allowedResources: ["root"] }
  const conflicting = yield* Effect.either(executeEvidenceTraversal(runtime, constrained, {
    ...ports, predictionOptions: () => Effect.succeed(["step-bound"])
  }))
  expect(Either.isLeft(conflicting)).toBe(true)
  expect(calls).toHaveLength(0)
})), 30000)

it.each([["TRAIN", 1], ["TRAIN", 2], ["AUDIT", 1]] as const)(
  "reopens a settled %s prefix with %i completed hops and sends only the suffix", (mode, prefixHops) => Effect.runPromise(
  Effect.scoped(Effect.gen(function* () {
    const root = yield* Effect.acquireRelease(Effect.sync(() => mkdtempSync(join(tmpdir(), "hswm-evidence-resume-"))),
      directory => Effect.sync(() => rmSync(directory, { recursive: true, force: true })))
    const received: Buffer[] = []
    const server = yield* Effect.acquireRelease(Effect.sync(() => createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on("data", (chunk: Buffer) => chunks.push(chunk))
      req.on("end", () => {
        received.push(Buffer.concat(chunks))
        const action: EvidenceAction = received.length < 3 ? { action: "FOLLOW", edgeId: "left" } : {
          action: "ANSWER", answer: "cyan", citations: definitions.slice(0, 3).map(d => ({ sourceId: d.id, quote: d.source }))
        }
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction: JSON.stringify(action), uncertainty: "loopback fixture" }) } }] }))
      })
    })), service => Effect.promise(() => new Promise<void>(resolve => {
      service.close(() => resolve())
      service.closeAllConnections()
    })))
    yield* Effect.tryPromise(() => once(server.listen(0, "127.0.0.1"), "listening"))
    const address = server.address()
    if (!address || typeof address === "string") return yield* Effect.fail("Expected a loopback port")
    const input = { ...request(mode), allowedResources: ["root", "bridge", "leaf"],
      cell: { ...request().cell, base_url: `http://127.0.0.1:${address.port}/v1` } }
    const open = () => makeCanonicalAtomV2DurableRuntimeFileLayer(root, "evidence-continued", schemaBytes, grants)
    const saved = yield* Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedEvidenceExample(runtime, nodes)
      const initial = yield* runtime.snapshot
      const base = scripted(runtime)
      let checkpoint: EvidenceTraversalResume["checkpoint"] | undefined
      let responseSha256: string | undefined
      let completedPrefix: EvidenceTraversalResume["hops"] | undefined
      const paused = yield* Effect.exit(executeEvidenceTraversal(runtime, input, { ...base,
        http: { postJson: () => Effect.die("Expected a checkpoint before transport") },
        checkpointedHttp: (call, at) => Effect.gen(function* () {
          if (received.length === prefixHops) {
            const pending = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(at)))
            const savedPrefix: { readonly hops: EvidenceTraversalResume["hops"] } =
              JSON.parse(new TextDecoder().decode(yield* runtime.readContent(pending.episodePrefix)))
            completedPrefix = savedPrefix.hops
            // This transport hook deliberately sends nothing for the pending checkpoint.
            return yield* Effect.interrupt
          }
          const response = yield* NativeAdaptiveHttpClient.postJson(call)
          checkpoint = at
          responseSha256 = createHash("sha256").update(response).digest("hex")
          return response
        }).pipe(Effect.mapError(() => new AdaptiveExecutorError({ code: "HTTP_FAILED", detail: "Fixture checkpoint read failed" }))),
      }))
      if (!Exit.isFailure(paused) || !Cause.isInterruptedOnly(paused.cause) || !checkpoint || !responseSha256 || !completedPrefix)
        return yield* Effect.fail("Only the registered settled prefix may precede the interrupted send")
      const settled = yield* runtime.snapshot
      expect(received).toHaveLength(prefixHops)
      expect(settled.canonical.revision).toBe(initial.canonical.revision + (mode === "TRAIN" ? prefixHops : 0))
      const prefix: EvidenceTraversalResume = { checkpoint, responseSha256, hops: completedPrefix }
      return { initial, settled, prefix }
    }).pipe(Effect.provide(open()))
    yield* Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      const readAgain = yield* runtime.snapshot
      expect(readAgain).toEqual(saved.settled)
      const base = scripted(runtime)
      const ports = { ...base, http: NativeAdaptiveHttpClient }
      const alteredBudget = yield* executeEvidenceTraversal(runtime, { ...input, maximumWireBytes: input.maximumWireBytes + 1 },
        ports, saved.prefix).pipe(Effect.either)
      expect(alteredBudget).toMatchObject({ _tag: "Left", left: { detail: "Archived traversal request, scope or budget differs" } })
      const wrongResponse = yield* executeEvidenceTraversal(runtime, input, ports, {
        ...saved.prefix, responseSha256: "0".repeat(64),
      }).pipe(Effect.either)
      expect(wrongResponse).toMatchObject({ _tag: "Left", left: { detail: "Resume prefix differs from the checkpointed route or settled response" } })
      let changedPolicyRejected = false
      if (mode === "TRAIN") {
        const last = saved.prefix.hops.at(-1)
        if (!last || last.result.status !== "UPDATED") return yield* Effect.fail("Missing admitted policy")
        const readback = last.result.readback
        const changed = { ...last, result: { ...last.result,
          readback: { ...readback, policy: { ...readback.policy, feedbackSha256: "0".repeat(64) } } } }
        const wrongPolicy = yield* executeEvidenceTraversal(runtime, input, ports, {
          ...saved.prefix, hops: [...saved.prefix.hops.slice(0, -1), changed],
        }).pipe(Effect.either)
        expect(wrongPolicy).toMatchObject({ _tag: "Left", left: { detail: "Resumed TRAIN policy differs from the admitted native content" } })
        changedPolicyRejected = true
      }
      expect(received).toHaveLength(prefixHops)
      expect(yield* runtime.snapshot).toEqual(saved.settled)

      const completed = yield* executeEvidenceTraversal(runtime, input, ports, saved.prefix)
      expect(completed).toMatchObject({ status: "ANSWERED", answer: "cyan" })
      expect(completed.hops.map(h => h.stepKey.atomUid)).toEqual(["step:root", "step:bridge", "step:leaf"])
      expect(completed.hops.slice(0, prefixHops)).toEqual(saved.prefix.hops)
      expect(completed.visited.map(value => value.sourceId)).toEqual(["root", "bridge", "leaf"])
      expect(completed.evidenceBytes).toBe(definitions.slice(0, 3).reduce((size, item) => size + Buffer.byteLength(item.source), 0))
      expect(completed.wireBytes).toBe(received.reduce((size, raw) => size + raw.byteLength, 0))
      expect(received).toHaveLength(3)
      expect(received.every(raw => !raw.includes("UNVISITED_SECRET_SENTINEL"))).toBe(true)
      const native = yield* runtime.snapshot
      expect(native.canonical.revision).toBe(saved.initial.canonical.revision + (mode === "TRAIN" ? 3 : 0))
      const history = yield* runtime.history
      let changedHeadRejected = false
      if (mode === "TRAIN") {
        expect(history.slice(-3).map(entry => entry.commit.writeBindings[0]?.key.atomUid)).toEqual(["policy:root", "policy:bridge", "policy:leaf"])
        const duplicate = yield* executeEvidenceTraversal(runtime, input, ports, saved.prefix).pipe(Effect.either)
        expect(duplicate).toMatchObject({ _tag: "Left", left: { detail: "Native head moved past the resumed evidence prefix" } })
        changedHeadRejected = true
      } else {
        expect(native).toEqual(saved.initial)
        expect(completed.hops.every(hop => hop.result.status === "AUDITED")).toBe(true)
      }
      expect(received).toHaveLength(3)
      expect(yield* runtime.snapshot).toEqual(native)
      if (process.env["HSWM_NATIVE_EVIDENCE_RESUME"] === "1") {
        console.log(JSON.stringify({ evidence: "NATIVE_EVIDENCE_PREFIX_CONTINUED", mode, beforeCalls: prefixHops, remainingCalls: 3 - prefixHops,
          initialRevision: saved.initial.canonical.revision, resumedRevision: saved.settled.canonical.revision, afterRevision: native.canonical.revision,
          checkpoint: saved.prefix.checkpoint.sha256, receipt: completed.receiptContent.sha256, evidenceBytes: completed.evidenceBytes,
          wireBytes: completed.wireBytes, requestBytes: received.map(body => body.byteLength), steps: completed.hops.map(h => h.stepKey.atomUid),
          changedBudgetRejected: true, changedResponseRejected: true, changedPolicyRejected, changedHeadRejected, modelCalls: 0 }))
      }
    }).pipe(Effect.provide(open()))
  })).pipe(Effect.provide(NodePosixServicesLive))), 45000)

it("binds signed local Permit consumption to an exact native Learn and resumes its unpublished W", () => Effect.runPromise(
  Effect.scoped(Effect.gen(function* () {
    const root = yield* Effect.acquireRelease(Effect.sync(() => mkdtempSync(join(tmpdir(), "hswm-learning-permit-"))),
      directory => Effect.sync(() => rmSync(directory, { recursive: true, force: true })))
    const received: Buffer[] = []
    const server = yield* Effect.acquireRelease(Effect.sync(() => createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on("data", (chunk: Buffer) => chunks.push(chunk))
      req.on("end", () => {
        received.push(Buffer.concat(chunks))
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
          prediction: "cyan", uncertainty: "local signed permit fixture"
        }) } }] }))
      })
    })), service => Effect.promise(() => new Promise<void>(resolve => {
      service.close(() => resolve())
      service.closeAllConnections()
    })))
    yield* Effect.tryPromise(() => once(server.listen(0, "127.0.0.1"), "listening"))
    const address = server.address()
    if (!address || typeof address === "string") return yield* Effect.fail("Expected a loopback port")
    const open = () => makeCanonicalAtomV2DurableRuntimeFileLayer(root, "evidence-permit-learning", schemaBytes, grants)
    const clock = () => new Date("2026-11-22T00:00:00.000Z")
    const target = (revision: number) => evidenceExampleTarget("policy:root", revision)
    const { owner, authorizationRef, scope } = target(1)
    const issuer = yield* makeEphemeralLocalPermitIssuer({
      keyId: "key:local-native-learn", authorizer: "principal:local-native-learn", policyVersion: "policy:local-native-learn",
      revocationEpoch: 0, clock
    })
    const verifier = yield* makeLocalPermitVerifierContext(issuer.trustSnapshotBytes)
    let signatures = 0
    const signer = {
      mintNonce: issuer.mintNonce,
      issue: (...args: Parameters<typeof issuer.issue>) => { signatures++; return issuer.issue(...args) }
    }
    const authority = { owner, authorizationRef, scope, authorizer: issuer.trustSnapshot.keys[0]!.authorizedAuthorizer,
      keyPolicyVersion: issuer.trustSnapshot.policyVersion, revocationEpoch: issuer.trustSnapshot.revocationEpoch, lifetimeMilliseconds: 60_000 }
    const admission = () => makeLocalActivationPermitAdmission(root, verifier, signer, authority, clock)
    const spec = { ...step.spec, event: "Scoped evidence question for local Permit authorization.", minimumConfidence: 0, minimumMargin: 0 }
    const cell = { base_url: `http://127.0.0.1:${address.port}/v1`, model: "LOCAL_PERMIT_LEARNING_FIXTURE", max_tokens: 32 }
    const decision = (revision: number) => ({ policyKey: target(revision).key, mode: "EXPLORE", features: {
      encoderRevision: evidenceExampleConfig.encoderRevision, eventSha256: contextHash(spec.event), values: [1, 0.25, 0, 0.5]
    } })
    const evaluate: ActivationLoopPorts<unknown, never>["evaluate"] = execution => Effect.sync(() => {
      expect(execution.trace?.prediction).toBe("cyan")
      return { reward: 1, observed: "fixture compared the observed marker", source: "independent-local-test", continue: true }
    })
    const saved = yield* Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedEvidenceExample(runtime, nodes)
      const before = yield* runtime.snapshot
      const plan = yield* prepareSemanticContext(runtime, spec)
      const port = admission()
      const stopped = new CanonicalAtomV2DurableRuntimeError({ reason: "JOURNAL_HEAD_MISMATCH", detail: "fixture stopped native publication" })
      const interrupted: Runtime = { ...runtime, submit: () => Effect.fail(stopped) }
      let proposal: ActivationProposal | undefined
      const result = yield* executeActivationLoop(runtime, plan, { decision: decision(0), cell, mode: "TRAIN", target: target(1) }, {
        http: NativeAdaptiveHttpClient, evaluate,
        beforeAdmit: prepared => Effect.sync(() => { proposal = prepared.proposal }),
        admit: candidate => port.admit(interrupted, plan, candidate),
      }).pipe(Effect.either)
      if (Either.isRight(result) || result.left !== stopped || !proposal)
        return yield* Effect.fail("Expected the fixture to stop after durable Permit consumption")
      const consumed = yield* port.recoverPermits()
      expect(consumed.commits).toHaveLength(1)
      expect(consumed.commits[0]?.priorHead.recordDigest).toBe(before.journalHead.sha256)
      expect(yield* runtime.snapshot).toEqual(before)
      expect(received).toHaveLength(1)
      expect(signatures).toBe(1)
      return { before, proposal, consumed }
    }).pipe(Effect.provide(open()))

    yield* Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      const before = yield* runtime.snapshot
      expect(before).toEqual(saved.before)
      const port = admission()
      const plan = yield* prepareSemanticContext(runtime, spec)
      const resumed = yield* port.admit(runtime, plan, saved.proposal)
      expect(resumed.consumption).toBe("RECOVERED_CONSUMPTION")
      expect(resumed.permit.recordSha256).toBe(saved.consumed.commits[0]?.recordSha256)
      expect(resumed.committed.state.journalHead.sha256).toBe(resumed.permit.expectedNextHead.recordDigest)
      expect(resumed.committed.state.canonical.revision).toBe(before.canonical.revision + 1)
      expect(signatures).toBe(1)
      expect(received).toHaveLength(1)
      const active = yield* prepareSemanticContext(runtime, spec)
      const duplicate = yield* port.admit(runtime, active, saved.proposal).pipe(Effect.either)
      expect(Either.isLeft(duplicate)).toBe(true)
      expect(yield* runtime.snapshot).toEqual(resumed.committed.state)

      const audit = yield* executeActivationLoop(runtime, active, { decision: decision(1), cell, mode: "AUDIT", target: target(2) }, {
        http: NativeAdaptiveHttpClient, evaluate, admit: () => Effect.die("AUDIT cannot call the local Permit writer"),
      })
      expect(audit.execution.selection.policyKey).toEqual(target(1).key)
      expect(audit.status).toBe("AUDITED")
      const forgedBindings = makeLocalActivationPermitAdmission(root, verifier, {
        ...signer,
        issue: (claims, ttl) => issuer.issue({ ...claims, proposalDigest: "0".repeat(64) }, ttl)
      }, authority, clock)
      const refused = yield* executeActivationLoop(runtime, active, { decision: decision(1), cell, mode: "TRAIN", target: target(2) }, {
        http: NativeAdaptiveHttpClient, evaluate, admit: candidate => forgedBindings.admit(runtime, active, candidate),
      }).pipe(Effect.either)
      expect(refused).toMatchObject({ _tag: "Left", left: { code: "PERMIT_VERIFICATION_FAILED" } })
      expect(yield* runtime.snapshot).toEqual(resumed.committed.state)
      expect((yield* port.recoverPermits()).commits).toHaveLength(1)
      const published = yield* executeActivationLoop(runtime, active, { decision: decision(1), cell, mode: "TRAIN", target: target(2) }, {
        http: NativeAdaptiveHttpClient, evaluate, admit: candidate => port.admit(runtime, active, candidate),
      })
      expect(published.readback?.atom.key).toEqual(target(2).key)
      const native = yield* runtime.snapshot
      const permits = yield* port.recoverPermits()
      const nativeHistory = yield* runtime.history
      expect(permits.commits).toHaveLength(2)
      expect(permits.commits[1]?.priorHead.recordDigest).toBe(resumed.committed.state.journalHead.sha256)
      expect(permits.head?.recordDigest).toBe(native.journalHead.sha256)
      expect(permits.commits.map(commit => commit.expectedNextHead.recordDigest)).toEqual(nativeHistory.slice(-2).map(item => item.record.sha256))
      expect(native.canonical.revision).toBe(saved.before.canonical.revision + 2)
      expect(signatures).toBe(2)
      expect(received).toHaveLength(4)
      if (process.env["HSWM_NATIVE_ACTIVATION_PERMIT"] === "1") {
        console.log(JSON.stringify({ evidence: "NATIVE_LEARN_LOCAL_PERMIT_CONSUMED", beforeRevision: saved.before.canonical.revision,
          afterRevision: native.canonical.revision, permitConsumptions: permits.commits.length, validSignaturesIssued: signatures,
          firstPermitSha256: resumed.permit.recordSha256, firstStepTraceSha256: resumed.stepTraceSha256,
          firstFeedbackSha256: resumed.feedbackSha256, finalNativeHeadSha256: native.journalHead.sha256,
          archiveRecoveryReusedPermit: true, wrongSignedProposalRejected: true, duplicateRejected: true,
          auditPolicyRevision: audit.execution.selection.policyKey.revisionId, localHttpRequests: received.length, modelCalls: 0 }))
      }
    }).pipe(Effect.provide(open()))
  })).pipe(Effect.provide(NodePosixServicesLive))), 80000)

it("signs the exact native Learn transition with its configured Permit scope in memory", () => fixture(runtime => Effect.gen(function* () {
  const target = evidenceExampleTarget("policy:root", 1)
  const spec = { ...step.spec, event: "Fixture for signing the exact native Learn", minimumConfidence: 0, minimumMargin: 0 }
  const plan = yield* prepareSemanticContext(runtime, spec)
  const initial = yield* runtime.snapshot
  const response = new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
    prediction: "cyan", uncertainty: "memory-only fixture"
  }) } }] }))
  const pause = new Error("Captured native proposal before any publication")
  let captured: ActivationProposal | undefined
  const reached = yield* executeActivationLoop(runtime, plan, {
    decision: { policyKey: evidenceExampleKey("policy:root"), mode: "EXPLORE", features: {
      encoderRevision: evidenceExampleConfig.encoderRevision, eventSha256: contextHash(spec.event), values: [1, 0.25, 0, 0.5]
    } }, cell: { base_url: "https://fixture.invalid/v1", model: "MEMORY_ONLY", max_tokens: 32 }, mode: "TRAIN", target
  }, { http: { postJson: () => Effect.succeed(response) },
    evaluate: () => Effect.succeed({ reward: 1, observed: "fixture observation", source: "independent-local-test", continue: true }),
    admit: proposal => Effect.sync(() => { captured = proposal }).pipe(Effect.zipRight(Effect.fail(pause))),
  }).pipe(Effect.either)
  if (Either.isRight(reached) || reached.left !== pause || !captured)
    return yield* Effect.fail("Expected a native outcome and unpublished proposal")
  const proposal = captured
  const clock = () => new Date("2026-11-22T00:00:00.000Z")
  const owner = { authorizer: "principal:permit-memory", keyPolicyVersion: "policy:permit-memory", revocationEpoch: 0 }
  const issuer = yield* makeEphemeralLocalPermitIssuer({
    keyId: "key:permit-memory", authorizer: owner.authorizer, policyVersion: owner.keyPolicyVersion,
    revocationEpoch: owner.revocationEpoch, clock
  })
  const trust = yield* makeLocalPermitVerifierContext(issuer.trustSnapshotBytes)
  const port = makeLocalActivationPermitAdmission("/never-opened-permit-memory-fixture", trust, issuer, {
    owner: target.owner, authorizationRef: target.authorizationRef, scope: target.scope, ...owner, lifetimeMilliseconds: 60_000
  }, clock)
  const wrongProposal = { ...proposal, candidate: { ...proposal.candidate,
    command: { ...proposal.candidate.command, readSet: [] } } }
  const rejected = yield* port.prepareSignedRequest(runtime, plan, wrongProposal, 0).pipe(Effect.either)
  expect(rejected).toMatchObject({ _tag: "Left", left: { detail: "Learning candidate differs from the exact native feedback replay" } })
  const signed = yield* port.prepareSignedRequest(runtime, plan, proposal, 0)
  const recorded = yield* verifyCanonicalPermitEnvelopeAgainstCallerSuppliedContext(
    signed.envelopeBytes, signed.expectedBindings, issuer.trustSnapshotBytes, clock().toISOString())
  expect(recorded.envelope.claims.priorHead.recordDigest).toBe(initial.journalHead.sha256)
  const mutable = { ...proposal }
  const changedWhileReading: Runtime = { ...runtime, readContent: descriptor => Effect.sync(() => {
    if (descriptor.sha256 === proposal.outcomeContent.sha256) mutable.candidate = wrongProposal.candidate
  }).pipe(Effect.zipRight(runtime.readContent(descriptor))) }
  const pinned = yield* port.prepareSignedRequest(changedWhileReading, plan, mutable, 0)
  expect(mutable.candidate).toBe(wrongProposal.candidate)
  expect(pinned.expectedBindings.proposalDigest).toBe(signed.expectedBindings.proposalDigest)
  expect(pinned.expectedBindings.expectedNextHead).toEqual(signed.expectedBindings.expectedNextHead)
  const wrongScope = verifyCanonicalPermitEnvelopeAgainstCallerSuppliedContext(signed.envelopeBytes,
    { ...signed.expectedBindings, scope: "isolated-example:other" }, issuer.trustSnapshotBytes, clock().toISOString())
  expect(Either.isLeft(wrongScope)).toBe(true)
  const revisedAuthorities = [
    { ...owner, authorizer: "principal:permit-memory-other" },
    { ...owner, keyPolicyVersion: "policy:permit-memory-next" },
    { ...owner, revocationEpoch: owner.revocationEpoch + 1 }
  ]
  for (const revised of revisedAuthorities) {
    const currentIssuer = yield* makeEphemeralLocalPermitIssuer({
      keyId: "key:permit-memory-revised", authorizer: revised.authorizer, policyVersion: revised.keyPolicyVersion,
      revocationEpoch: revised.revocationEpoch, clock
    })
    const currentTrust = yield* makeLocalPermitVerifierContext(currentIssuer.trustSnapshotBytes)
    const current = makeLocalActivationPermitAdmission("/never-opened-permit-memory-fixture", currentTrust, currentIssuer, {
      owner: target.owner, authorizationRef: target.authorizationRef, scope: target.scope, ...revised, lifetimeMilliseconds: 60_000
    }, clock)
    const renewed = yield* current.prepareSignedRequest(runtime, plan, proposal, 0)
    expect(renewed.expectedBindings.proposalDigest).toBe(signed.expectedBindings.proposalDigest)
    expect(renewed.expectedBindings.expectedNextHead).toEqual(signed.expectedBindings.expectedNextHead)
    expect(renewed.expectedBindings.executionIntentDigest).not.toBe(signed.expectedBindings.executionIntentDigest)
    const reused = verifyCanonicalPermitEnvelopeAgainstCallerSuppliedContext(
      signed.envelopeBytes, { ...signed.expectedBindings, ...revised,
        executionIntentDigest: renewed.expectedBindings.executionIntentDigest }, issuer.trustSnapshotBytes, clock().toISOString())
    expect(Either.isLeft(reused)).toBe(true)
  }
  let moved = false
  const driftingRuntime: Runtime = { ...runtime, snapshot: runtime.snapshot.pipe(Effect.map(snapshot => moved
    ? { ...snapshot, journalHead: { ...snapshot.journalHead, sha256: "0".repeat(64) } } : snapshot)) }
  const staleSignature = makeLocalActivationPermitAdmission("/never-opened-permit-memory-fixture", trust, {
    mintNonce: issuer.mintNonce,
    issue: (claims, lifetime) => { moved = true; return issuer.issue(claims, lifetime) }
  }, { owner: target.owner, authorizationRef: target.authorizationRef, scope: target.scope, ...owner, lifetimeMilliseconds: 60_000 }, clock)
  const stale = yield* staleSignature.prepareSignedRequest(driftingRuntime, plan, proposal, 0).pipe(Effect.either)
  expect(stale).toMatchObject({ _tag: "Left", left: { detail: "Native predecessor changed before applying this exact Permit" } })
  expect(yield* runtime.snapshot).toEqual(initial)
  // Memory only: reproduce the predicted successor to check its exact head.
  const replay = yield* runtime.submit(proposal.candidate)
  expect(replay.receipt.record.sha256).toBe(signed.expectedBindings.expectedNextHead.recordDigest)
  expect(replay.state.canonical.revision).toBe(initial.canonical.revision + 1)
  if (process.env["HSWM_NATIVE_ACTIVATION_PERMIT"] === "1") {
    console.log(JSON.stringify({ evidence: "NATIVE_LEARN_PERMIT_PREPARED_IN_MEMORY", priorRevision: initial.canonical.revision,
      nextRevision: replay.state.canonical.revision, predictedHeadSha256: signed.expectedBindings.expectedNextHead.recordDigest,
      actualMemoryHeadSha256: replay.receipt.record.sha256, signedExecutionIntentSha256: signed.expectedBindings.executionIntentDigest,
      signatureVerified: true, modifiedReadSetRejected: true, wrongScopeRejected: true,
      changedAuthorityBindingsRejected: revisedAuthorities.length, staleHeadAfterSignatureRejected: true,
      inputReplacementDuringReplayIsolated: true, diskPermitConsumptions: 0, modelCalls: 0 }))
  }
})), 25000)
