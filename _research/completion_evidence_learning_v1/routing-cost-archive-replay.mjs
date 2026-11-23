/** Bind the original analysis identity during a strict two-response archive replay. */
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import {
  CanonicalAtomV2ContentStore, makeCanonicalAtomV2ContentStoreMemoryLayer
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-content.js'
import { canonical, sha256 } from './domain.mts'
import { executeQuality, executeQualityClassification, executeSharedJudgments } from './quality-native.mjs'
import { executeJudgmentStage } from './judgment-run.mjs'
import { interceptFirstRequest, rehearsalJudgmentResponse } from './routing-cost-remaining-preview.mjs'

const traceMediaType = 'application/vnd.hswm.semantic-context-trace-v1+json'
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const need = (ok, detail) => { if (!ok) throw new Error(detail) }
const same = (a, b) => canonical(a) === canonical(b)
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

export function requestedAnalysis(secondRequest, operator = 'direct') {
  const [message] = secondRequest.messages
  const lines = message.content.split('\n')
  const payload = JSON.parse(lines[1])
  const event = JSON.parse(payload.event)
  const marker = operator === 'reasoned' ? 'EVENT' : 'EVENT TO COMPUTE'
  need(['direct', 'reasoned'].includes(operator) && secondRequest.messages.length === 1 && message.role === 'user' &&
    payload.contract === 'hswm-semantic-context-predict/v1' && payload.frames.length === 1 &&
    event.phase === 'JUDGE' && digest(event.analysis?.traceSha256) && typeof event.analysis.text === 'string' &&
    payload.event === payload.frames[0].event && lines.at(-3) === marker && lines.at(-2) === payload.event,
  'Archived judgment does not name one exact analysis trace')
  return event.analysis
}

export const readArchivedAnalysis = (runtime, store, secondRequest, operator) => Effect.gen(function* () {
  const analysis = yield* Effect.try(() => requestedAnalysis(secondRequest, operator))
  const file = join(store, 'objects', analysis.traceSha256)
  const stat = yield* Effect.tryPromise(() => lstat(file))
  need(stat.isFile() && stat.size > 0 && stat.size <= 65536, 'Archived analysis is not one bounded native object')
  const traceContent = { mediaType: traceMediaType, sha256: analysis.traceSha256, byteLength: stat.size }
  const bytes = yield* runtime.readContent(traceContent)
  const trace = decode(bytes)
  need(sha256(bytes) === traceContent.sha256 && trace.contract === 'hswm-semantic-context-trace/v1' &&
    trace.prediction === 'ANALYSIS_COMPLETE' && trace.uncertainty === analysis.text && trace.canonicalWrite === false,
  'Archived analysis object does not match the second request')
  return { ...trace, traceContent }
})

export const bindReplayedAnalysis = (runtime, rebuilt, original) => Effect.gen(function* () {
  const { executionId: newId, requestContent: newRequest, traceContent: newTrace, ...measured } = rebuilt
  const { executionId: oldId, requestContent: oldRequest, traceContent: oldTrace, ...archived } = original
  need(typeof oldId === 'string' && oldId.length > 0 && typeof newId === 'string' && newId.length > 0 &&
    same(measured, archived), 'Replayed analysis differs from the archived trace beyond execution identity')
  const prev = decode(yield* runtime.readContent(oldRequest))
  const next = decode(yield* runtime.readContent(newRequest))
  const { executionId: prevId, ...oldBody } = prev
  const { executionId: nextId, ...newBody } = next
  need(prevId === oldId && nextId === newId && same(oldBody, newBody), 'Replayed analysis request differs from the archived native request')
  const oldBytes = yield* runtime.readContent(oldTrace)
  const newBytes = yield* runtime.readContent(newTrace)
  need(same(decode(oldBytes), { executionId: oldId, requestContent: oldRequest, ...archived }) &&
    same(decode(newBytes), { executionId: newId, requestContent: newRequest, ...measured }),
  'Replay trace summaries do not match their native bytes')
  return original
})

export const withAnalysisReplay = (r, rt, original, judgmentCount = 1) => {
  need([1, 2].includes(judgmentCount), 'Replay requires one or two judgments')
  let calls = 0
  return {
    ...r,
    executeActivationLoop: (...args) => Effect.gen(function* () {
      const step = ++calls
      need(step <= judgmentCount + 1, 'Unexpected extra replay stage')
      const answer = yield* r.executeActivationLoop(...args)
      if (step > 1) return answer
      const trace = yield* bindReplayedAnalysis(rt, answer.execution.trace, original)
      return { ...answer, execution: { ...answer.execution, trace } }
    })
  }
}

export const withMemoryEvidence = (frozen, use) => Effect.gen(function* () {
  const memory = yield* CanonicalAtomV2ContentStore
  const runtime = { ...frozen, stageContent: memory.put,
    readContent: descriptor => memory.get(descriptor).pipe(Effect.catchIf(
      error => error.reason === 'CONTENT_NOT_FOUND', () => frozen.readContent(descriptor))),
    submit: () => Effect.fail(new Error('Archive rehearsal cannot submit native writes'))
  }
  return yield* use(runtime)
}).pipe(Effect.provide(makeCanonicalAtomV2ContentStoreMemoryLayer()))

const matchesRecordedRequest = (request, wire, plan, model) => wire !== undefined &&
  Buffer.from(request.body).equals(Buffer.from(wire.requestBody)) &&
  wire.response.response.model === model && request.url === `${plan.transport}/chat/completions`

/** Consume a verified recorded response locally, then release the untouched second stage. */
export function replayFirstResponse(wire, plan, model, next, onReplayed) {
  let replayed = false, released = false
  return { postJson: request => Effect.suspend(() => {
    if (!replayed) {
      if (!matchesRecordedRequest(request, wire, plan, model)) {
        return Effect.fail(new Error('Rebuilt first request differs from the recorded wire'))
      }
      replayed = true
      onReplayed(wire.number)
      return Effect.succeed(wire.responseBody)
    }
    if (released) return Effect.fail(new Error('Resumed treatment attempted a third provider stage'))
    released = true
    return next.postJson(request)
  }) }
}

/** Preview only the recorded request. Its saved response is not interpreted here. */
export const verifyRecordedTargetRequest = (r, rt, storeRoot, c, operator, plan, model, wires) => Effect.gen(function* () {
  need([1, 2].includes(wires.length), 'Recorded target must be the first or second request')
  const probe = interceptFirstRequest(), target = wires.at(-1)
  let runtime = r, http = probe.http
  if (wires.length === 2) {
    const original = yield* readArchivedAnalysis(rt, join(storeRoot, 'stores', 'frozen'), target.request, operator)
    runtime = withAnalysisReplay(r, rt, original)
    http = replayFirstResponse(wires[0], plan, model, probe.http, () => {})
  }
  const outcome = yield* Effect.either(executeQuality(runtime, rt, c, operator, plan, model, http))
  yield* Effect.try({ try: () => {
    need(matchesRecordedRequest(probe.finish(outcome), target, plan, model),
      'Rebuilt target request differs from the recorded wire')
  }, catch: error => error })
})

export const readRecordedAnalysisEvidence = (runtime, storeRoot, operator, wires) => Effect.gen(function* () {
  need(wires.length === 2, 'A recorded analysis requires both verified wire stages')
  const trace = yield* readArchivedAnalysis(runtime, join(storeRoot, 'stores', 'frozen'), wires[1].request, operator)
  need(trace.transport?.request?.sha256 === sha256(wires[0].requestBody) &&
    trace.transport?.response?.sha256 === sha256(wires[0].responseBody),
  'The archived analysis trace does not bind the original first wire')
  const objects = yield* Effect.forEach([trace.requestContent, trace.traceContent], descriptor =>
    runtime.readContent(descriptor).pipe(Effect.map(bytes => ({ descriptor, bytes }))))
  return { trace, firstWire: wires[0], objects }
})

const restoreAnalysisObjects = (runtime, recorded) => Effect.gen(function* () {
  for (const item of recorded.objects) {
    const restored = yield* runtime.stageContent(item.descriptor.mediaType, item.bytes)
    need(same(restored, item.descriptor), 'Analysis evidence does not reproduce its archived descriptor')
  }
})

/** Hold the recorded first response and its identity fixed, then stop at judgment transport. */
export const captureJudgmentWithRecordedAnalysis = (r, frozen, c, operator, plan, model, recorded) =>
  withMemoryEvidence(frozen, temporary => Effect.gen(function* () {
    yield* restoreAnalysisObjects(temporary, recorded)
    const probe = interceptFirstRequest()
    let consumed = false
    const http = replayFirstResponse(recorded.firstWire, plan, model, probe.http, () => { consumed = true })
    const outcome = yield* Effect.either(executeQuality(withAnalysisReplay(r, temporary, recorded.trace), temporary, c, operator, plan, model, http))
    return yield* Effect.try({ try: () => {
      need(consumed, 'The exact first request did not consume the archived analysis response')
      return probe.finish(outcome)
    }, catch: error => error })
  }))

/** Provide the held observation directly to the native final stage, without replaying a different first request. */
export const captureJudgmentWithHeldAnalysis = (r, frozen, c, operator, plan, model, recorded) =>
  withMemoryEvidence(frozen, temporary => Effect.gen(function* () {
    need(["direct", "reasoned"].includes(operator), 'Held-analysis preview requires a registered judgment operator')
    yield* restoreAnalysisObjects(temporary, recorded)
    const analysis = { text: recorded.trace.uncertainty, traceSha256: recorded.trace.traceContent.sha256 }
    const probe = interceptFirstRequest()
    const judgment = operator === 'direct'
      ? executeJudgmentStage(r, temporary, c, operator, plan, model, probe.http, 'JUDGE', analysis)
      : executeQualityClassification(r, temporary, c, operator, plan, model, probe.http, analysis)
    const outcome = yield* Effect.either(judgment)
    return yield* Effect.try({ try: () => probe.finish(outcome), catch: error => error })
  }))

/** Run the whole native sequence using a recorded analysis and two scoped fixture replies. */
export const rehearseSharedJudgmentFlow = (r, frozen, c, plan, model, spec) =>
  withMemoryEvidence(frozen, temporary => Effect.gen(function* () {
    const { recorded, order, analysisPresentation, judgmentBodies, tokenize, contextLimit, reservationLimit, overrides = [] } = spec
    need(judgmentBodies.length === 2 && Number.isSafeInteger(contextLimit) && contextLimit > 0 &&
      Number.isSafeInteger(reservationLimit) && reservationLimit > 0, 'Rehearsal requires two prepared judgments and explicit token limits')
    yield* restoreAnalysisObjects(temporary, recorded)
    const expected = [recorded.firstWire.requestBody, ...judgmentBodies]
    const replies = [recorded.firstWire.responseBody, ...order.map(op => rehearsalJudgmentResponse(c, op, model))]
    for (const [index, reply] of overrides) replies[index] = reply
    let reservedTokens = 0, attempts = 0, responses = 0, stopped = null
    const http = { postJson: request => Effect.suspend(() => {
      const index = attempts++
      if (!expected[index] || request.url !== `${plan.transport}/chat/completions` || !Buffer.from(request.body).equals(expected[index])) {
        stopped = 'REQUEST_MISMATCH'
        return Effect.fail(new Error('Rehearsed request differs from its exact prepared wire'))
      }
      const body = decode(request.body)
      const reservation = tokenize(body).length + body.max_tokens
      if (reservation > contextLimit || reservedTokens + reservation > reservationLimit) {
        stopped = 'BUDGET_REFUSED'
        return Effect.fail(new Error('Shared analysis or judgment would exceed its reserved budget'))
      }
      reservedTokens += reservation
      const reply = replies[index]
      if (reply instanceof Error) {
        stopped = 'FIXTURE_TRANSPORT_UNKNOWN'
        return Effect.fail(reply)
      }
      responses++
      return Effect.succeed(reply)
    }) }
    const result = yield* Effect.either(executeSharedJudgments(withAnalysisReplay(r, temporary, recorded.trace, 2),
      temporary, c, plan, model, http, order, analysisPresentation))
    return { result, attempts, responses, reservedTokens, stopped }
  }))

export const replayRecordedTreatment = (r, rt, storeRoot, c, operator, plan, model, wires) => Effect.gen(function* () {
  if (wires.length !== 2) return yield* Effect.fail(new Error('Recorded replay requires exactly two captured responses'))
  const original = yield* readArchivedAnalysis(rt, join(storeRoot, 'stores', 'frozen'), wires[1].request, operator)
  let cursor = 0
  let mismatch
  const http = { postJson: request => Effect.suspend(() => {
    const expected = wires[cursor++]
    if (!matchesRecordedRequest(request, expected, plan, model)) {
      mismatch = new Error('Rebuilt request bytes, model or destination differ from the archived wire')
      return Effect.fail(mismatch)
    }
    return Effect.succeed(expected.responseBody)
  }) }
  const outcome = yield* Effect.either(executeQuality(withAnalysisReplay(r, rt, original), rt, c, operator, plan, model, http))
  if (mismatch) return yield* Effect.fail(mismatch)
  if (outcome._tag === 'Left') return yield* Effect.fail(outcome.left)
  const result = outcome.right
  if (cursor !== 2 || result.analysis?.traceSha256 !== original.traceContent.sha256 ||
    result.stages.length !== 2 || !result.stages[1].result?.execution?.trace) {
    return yield* Effect.fail(new Error('Recorded replay did not verify both native stages'))
  }
  return result
})
