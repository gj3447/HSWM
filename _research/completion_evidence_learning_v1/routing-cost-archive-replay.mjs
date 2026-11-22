/** Bind the original analysis identity during a strict two-response archive replay. */
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import {
  CanonicalAtomV2ContentStore, makeCanonicalAtomV2ContentStoreMemoryLayer
} from '../../src/hswm/effect-runtime/dist/canonical-atom-v2-content.js'
import { canonical, sha256 } from './domain.mts'

const traceMediaType = 'application/vnd.hswm.semantic-context-trace-v1+json'
const decode = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const need = (ok, detail) => { if (!ok) throw new Error(detail) }
const same = (a, b) => canonical(a) === canonical(b)
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

export function requestedAnalysis(secondRequest) {
  const [message] = secondRequest.messages
  const lines = message.content.split('\n')
  const payload = JSON.parse(lines[1])
  const event = JSON.parse(payload.event)
  need(secondRequest.messages.length === 1 && message.role === 'user' &&
    payload.contract === 'hswm-semantic-context-predict/v1' && payload.frames.length === 1 &&
    event.phase === 'JUDGE' && digest(event.analysis?.traceSha256) && typeof event.analysis.text === 'string' &&
    payload.event === payload.frames[0].event && lines.at(-3) === 'EVENT TO COMPUTE' && lines.at(-2) === payload.event,
  'Archived judgment does not name one exact analysis trace')
  return event.analysis
}

export const readArchivedAnalysis = (runtime, store, secondRequest) => Effect.gen(function* () {
  const analysis = yield* Effect.try(() => requestedAnalysis(secondRequest))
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

export const withAnalysisReplay = (r, rt, original) => {
  let calls = 0
  return {
    ...r,
    executeActivationLoop: (...args) => Effect.gen(function* () {
      const step = ++calls
      need(step <= 2, 'Unexpected third replay stage')
      const answer = yield* r.executeActivationLoop(...args)
      if (step === 2) return answer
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
