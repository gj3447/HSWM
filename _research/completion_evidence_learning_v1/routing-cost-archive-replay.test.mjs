import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { bindReplayedAnalysis, replayFirstResponse, requestedAnalysis, withMemoryEvidence } from './routing-cost-archive-replay.mjs'
import { sha256 } from './domain.mts'

const encode = value => Buffer.from(JSON.stringify(value))
const mediaType = 'application/json'
const traceMediaType = 'application/vnd.hswm.semantic-context-trace-v1+json'
const traceSha256 = 'a'.repeat(64)
const analysis = { text: 'Comparison', traceSha256 }
const secondRequest = analysis => {
  const event = JSON.stringify({ phase: 'JUDGE', analysis })
  const payload = { contract: 'hswm-semantic-context-predict/v1', event, frames: [{ event }] }
  return { messages: [{ role: 'user', content: ['Execute the supplied rules', JSON.stringify(payload), 'EXECUTE NOW',
    'EVENT TO COMPUTE', event, 'Apply those rules.'].join('\n') }] }
}

test('requires the same exact analysis anchor in the archived judgment event and frame', () => {
  assert.deepEqual(requestedAnalysis(secondRequest(analysis)), analysis)
  const forged = secondRequest(analysis)
  const lines = forged.messages[0].content.split('\n')
  const payload = JSON.parse(lines[1])
  payload.frames[0].event = JSON.stringify({ phase: 'JUDGE', analysis: { ...analysis, traceSha256: 'b'.repeat(64) } })
  lines[1] = JSON.stringify(payload)
  forged.messages[0].content = lines.join('\n')
  assert.throws(() => requestedAnalysis(forged), /one exact analysis trace/)
})

const frozen = {
  readContent: () => Effect.fail(new Error('Unexpected frozen read')),
  stageContent: () => Effect.fail(new Error('Unexpected frozen write')),
  submit: () => Effect.fail(new Error('Unexpected native commit'))
}
const stagedTrace = (runtime, executionId, content = 'fixed', prediction = 'ANALYSIS_COMPLETE') => Effect.gen(function* () {
  const requestContent = yield* runtime.stageContent(mediaType, encode({ executionId, content }))
  const trace = { contract: 'hswm-semantic-context-trace/v1', executionId, requestContent, prediction,
    uncertainty: 'Comparison', canonicalWrite: false }
  const traceContent = yield* runtime.stageContent(traceMediaType, encode(trace))
  return { ...trace, traceContent }
})

test('reuses the archived trace only when all fields except replay identity match', async () => {
  await Effect.runPromise(withMemoryEvidence(frozen, runtime => Effect.gen(function* () {
    const original = yield* stagedTrace(runtime, 'historical-id')
    const rebuilt = yield* stagedTrace(runtime, 'rehearsal-id')
    assert.notEqual(rebuilt.traceContent.sha256, original.traceContent.sha256)
    assert.deepEqual(yield* bindReplayedAnalysis(runtime, rebuilt, original), original)
  })))
  for (const [content, output, expected] of [
    ['different request', 'ANALYSIS_COMPLETE', /archived native request/],
    ['fixed', 'WRONG', /beyond execution identity/]
  ]) {
    await assert.rejects(Effect.runPromise(withMemoryEvidence(frozen, runtime => Effect.gen(function* () {
      const original = yield* stagedTrace(runtime, 'historical-id')
      const rebuilt = yield* stagedTrace(runtime, 'rehearsal-id', content, output)
      return yield* bindReplayedAnalysis(runtime, rebuilt, original)
    }))), expected)
  }
})

test('memory staging leaves frozen content and native mutation ports isolated', async () => {
  const archivedBytes = encode({ stored: true })
  const descriptor = { mediaType, sha256: sha256(archivedBytes), byteLength: archivedBytes.byteLength }
  let archivedReads = 0
  const reader = { ...frozen, readContent: key => Effect.sync(() => {
    ++archivedReads
    assert.deepEqual(key, descriptor)
    return archivedBytes
  }) }
  await Effect.runPromise(withMemoryEvidence(reader, runtime => Effect.gen(function* () {
    const bytes = encode({ temporary: true })
    const staged = yield* runtime.stageContent(mediaType, bytes)
    assert.deepEqual(Buffer.from(yield* runtime.readContent(staged)), bytes)
    assert.deepEqual(yield* runtime.readContent(descriptor), archivedBytes)
    const corrupt = yield* Effect.either(runtime.readContent({ ...staged, byteLength: staged.byteLength + 1 }))
    assert.equal(corrupt.left.reason, 'CONTENT_CORRUPT')
    const attempted = yield* Effect.either(runtime.submit({}))
    assert.match(attempted.left.message, /cannot submit/)
  })))
  assert.equal(archivedReads, 1)
})

test('replays the first response only for the exact wire then invokes the suffix once', async () => {
  const plan = { transport: 'http://fixture.invalid/v1' }, model = 'fictional-model'
  const url = plan.transport + '/chat/completions'
  const firstRequest = encode({ model, messages: [{ role: 'user', content: 'inspect the source' }] })
  const secondRequest = encode({ model, messages: [{ role: 'user', content: 'judge using the analysis' }] })
  const recorded = encode({ model, prediction: 'ANALYSIS_COMPLETE' })
  const judgment = encode({ model, prediction: 'U' }), replayed = [], outgoing = []
  const transport = replayFirstResponse({
    number: 4, requestBody: firstRequest, response: { response: { model } }, responseBody: recorded
  }, plan, model, { postJson: request => Effect.sync(() => { outgoing.push(request); return judgment }) }, id => replayed.push(id))

  await assert.rejects(Effect.runPromise(transport.postJson({ url, body: secondRequest })), /first request differs/)
  await assert.rejects(Effect.runPromise(transport.postJson({ url: 'http://other.invalid', body: firstRequest })), /first request differs/)
  assert.deepEqual(outgoing, [])
  assert.deepEqual(await Effect.runPromise(transport.postJson({ url, body: firstRequest })), recorded)
  assert.deepEqual(replayed, [4])
  assert.deepEqual(outgoing, [])
  assert.deepEqual(await Effect.runPromise(transport.postJson({ url, body: secondRequest })), judgment)
  assert.deepEqual(outgoing, [{ url, body: secondRequest }])
  await assert.rejects(Effect.runPromise(transport.postJson({ url, body: secondRequest })), /third provider stage/)
  assert.equal(outgoing.length, 1)
})
