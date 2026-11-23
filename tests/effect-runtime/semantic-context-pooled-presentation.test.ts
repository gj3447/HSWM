import { Either, Effect } from "effect"
import { expect, it } from "vitest"
import type { AdaptiveHttpClientShape } from "../../src/hswm/effect-runtime/src/adaptive-executor.js"
import { contextHash, contextJson } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"
import { compilePooledContext, expandPooledContext, type PooledSemanticContext } from "../../src/hswm/effect-runtime/src/semantic-context-pool-domain.js"
import { renderContextPrompt } from "../../src/hswm/effect-runtime/src/semantic-context-presentation-domain.js"
import { assembleSemanticContext, executeSelectedSemanticContext, prepareSemanticContext } from "../../src/hswm/effect-runtime/src/semantic-context-runtime.js"
import { NodePosixServicesLive } from "../../src/hswm/effect-runtime/src/effect-posix-services.js"
import { decisionFor, spec, unwrap, withContextFixture } from "./semantic-context-fixture.js"

const event = '한글 + "literal"\ncontext payload with exact newlines'
const run = <A, E>(effect: Effect.Effect<A, E, import("../../src/hswm/effect-runtime/src/effect-posix-filesystem.js").PosixFileSystem |
  import("../../src/hswm/effect-runtime/src/effect-bounded-subprocess.js").BoundedSubprocess>) =>
  Effect.runPromise(effect.pipe(Effect.provide(NodePosixServicesLive)))

it("preserves the serialized payload, repeated incidences, and exact participant versions", () => run(withContextFixture(runtime => Effect.gen(function* () {
  const plan = yield* prepareSemanticContext(runtime, { ...spec, event })
  const { assembly } = yield* assembleSemanticContext(runtime, plan, decisionFor(plan))
  if (!assembly) return yield* Effect.fail("Expected a selected context")
  const first = assembly.payload.frames[0]!
  const evidence = first.roles.find(role => role.role === "evidence")!
  const repeat = { ...evidence, role: "exception", referenceType: "hswm:additional-role" }
  const otherRevision = { ...evidence, key: { ...evidence.key, revisionId: evidence.key.revisionId + 1 } }
  const second = { ...first, roles: [...first.roles, repeat, otherRevision] }
  const payload = { ...assembly.payload, frames: [first, second] }
  const pinned = contextHash(payload)
  const view = unwrap(compilePooledContext(payload))
  expect(view.context.event).toBe(event)
  expect(view.frames.every(frame => !Object.hasOwn(frame, "event"))).toBe(true)
  expect(view.participants.length).toBe(first.roles.length + 1)
  expect(view.frames[1]!.roles.at(-2)?.[2]).toBe(view.frames[0]!.roles.find(role => role[1] === "evidence")?.[2])
  expect(view.frames[1]!.roles.at(-1)?.[2]).not.toBe(view.frames[1]!.roles.at(-2)?.[2])

  const prompt = unwrap(renderContextPrompt({ payload }, "pooled_context_v1"))
  const onWire = JSON.parse(prompt.split("\n")[1]!) as PooledSemanticContext
  expect(contextJson(unwrap(expandPooledContext(onWire, pinned)))).toBe(contextJson(payload))
  expect(Either.isLeft(expandPooledContext(onWire, "0".repeat(64)))).toBe(true)
  expect(Either.isLeft(expandPooledContext({ ...onWire, participants: [...onWire.participants, onWire.participants[0]!] }, pinned))).toBe(true)
  const displaced = { ...onWire.frames[0]!, roles: [...onWire.frames[0]!.roles].reverse() }
  expect(Either.isLeft(expandPooledContext({ ...onWire, frames: [displaced, onWire.frames[1]!] }, pinned))).toBe(true)
  const dangling = { ...onWire.frames[0]!, roles: [["hswm:semantic:role", "subject", 999] as const, ...onWire.frames[0]!.roles.slice(1)] }
  expect(Either.isLeft(expandPooledContext({ ...onWire, frames: [dangling, onWire.frames[1]!] }, pinned))).toBe(true)
  const extra = { ...onWire.frames[0]!, event: "unbound replacement" }
  expect(Either.isLeft(expandPooledContext({ ...onWire, frames: [extra, onWire.frames[1]!] }, pinned))).toBe(true)
  expect(Either.isLeft(compilePooledContext({ ...payload, frames: [first, { ...second, event: "different" }] }))).toBe(true)
  const conflicting = { ...second, roles: [{ ...second.roles[0]!, owner: "other owner" }, ...second.roles.slice(1)] }
  expect(Either.isLeft(compilePooledContext({ ...payload, frames: [first, conflicting] }))).toBe(true)
}))))

it("keeps the complete native byte guard while fitting the shorter pooled prompt", () => run(withContextFixture(runtime => Effect.gen(function* () {
  const longEvent = event.repeat(105)
  const originalPlan = yield* prepareSemanticContext(runtime, { ...spec, event: longEvent })
  const original = yield* assembleSemanticContext(runtime, originalPlan, decisionFor(originalPlan))
  if (!original.assembly) return yield* Effect.fail("Expected a selected context")
  const budget = original.assembly.contextBytes + 64
  const plan = yield* prepareSemanticContext(runtime, { ...originalPlan.spec, maximumContextBytes: budget })
  const { assembly, selection } = yield* assembleSemanticContext(runtime, plan, decisionFor(plan))
  if (!assembly) return yield* Effect.fail("Expected a selected context")
  expect(assembly.contextBytes).toBeLessThanOrEqual(budget)
  const unpooled = unwrap(renderContextPrompt(assembly, "execution_tail"))
  expect(Buffer.byteLength(unpooled)).toBeGreaterThan(budget)

  let requests = 0
  const cell = { base_url: "https://fixture.invalid/v1", model: "SCRIPTED", max_tokens: 32 }
  const http: AdaptiveHttpClientShape = { postJson: request => Effect.sync(() => {
    requests++
    const posted = JSON.parse(Buffer.from(request.body).toString("utf8")) as { messages: [{ content: string }] }
    const pooled = JSON.parse(posted.messages[0].content.split("\n")[1]!) as PooledSemanticContext
    expect(contextJson(unwrap(expandPooledContext(pooled, contextHash(assembly.payload))))).toBe(contextJson(assembly.payload))
    return new TextEncoder().encode(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ prediction: "observed", uncertainty: "local fixture" }) } }]
    }))
  }) }
  expect(yield* Effect.either(executeSelectedSemanticContext(runtime, plan, selection, cell, http, "execution_tail")))
    .toMatchObject({ _tag: "Left", left: { code: "CONTEXT_BUDGET_EXCEEDED" } })
  expect(requests).toBe(0)
  const executed = yield* executeSelectedSemanticContext(runtime, plan, selection, cell, http, "pooled_context_v1")
  expect(executed.trace?.canonicalWrite).toBe(false)
  expect(requests).toBe(1)
}))))
