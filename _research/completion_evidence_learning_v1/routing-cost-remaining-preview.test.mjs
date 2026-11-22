import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Effect, Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { buildResumeQueue } from './live-routing-resume.mjs'
import { checkFirstRequest, checkJudgmentRequest, interceptFirstRequest, rehearsalAnalysis, rehearsalResponses } from './routing-cost-remaining-preview.mjs'
import { canonical, sha256 } from './domain.mts'
import { eventFor, sourceFor } from './judgment-domain.mts'

test('preview and live execution use the same contiguous AB/BA suffix', () => {
  const panels = (name, n) => Array.from({ length: n }, (_, i) => ({ id: name + i, panel: name }))
  const cases = [...panels('primary', 24), ...panels('trigger', 6)]
  const ids = cases.map(c => c.id)
  const remaining = { always_reasoned: ids.slice(19), fixed_router: ids.slice(20) }
  const queue = buildResumeQueue(cases, remaining)
  assert.deepEqual(queue.map(row => row.originalIndex), Array.from({ length: 21 }, (_, i) => i + 39))
  assert.deepEqual(queue[0], { arm: 'always_reasoned', c: cases[19], originalIndex: 39 })
  assert.deepEqual(queue[9], { arm: 'always_reasoned', c: cases[24], originalIndex: 48 })
  assert.throws(() => buildResumeQueue(cases, { ...remaining, fixed_router: [ids[0], ...ids.slice(21)] }), /AB\/BA/)
  assert.throws(() => buildResumeQueue(cases, { ...remaining, fixed_router: Array(10).fill(ids[20]) }), /eleven baseline/)
})

const plan = { transport: 'https://fixture.invalid/v1', maxTokens: 384, sampling: { seed: 20261121, temperature: 0.7, top_p: 0.8 } }
const c = { task: 'VERIFY_CLAIM', question: 'Does this follow?', documentId: 4, title: 'Fixture', sentences: ['A result.'] }
const sample = (source = sourceFor(c)) => {
  const event = canonical(eventFor(c, 'ANALYZE'))
  const packet = { contract: 'hswm-semantic-context-predict/v1', event, frames: [{
    event, relation: { key: { atomUid: 'rule:4:direct' } },
    roles: ['subject', 'context', 'evidence', 'exception'].map(role => role === 'evidence'
      ? { role, contentUtf8: source, contentSha256: sha256(source) } : { role })
  }] }
  return { model: 'fixture', max_tokens: 384, ...plan.sampling,
    messages: [{ role: 'user', content: ['Fixture', JSON.stringify(packet), 'EVENT', event, 'End'].join('\n') }],
    response_format: { type: 'json_schema', json_schema: { name: 'hswm_prediction', strict: true,
      schema: { type: 'object', properties: { prediction: { type: 'string', enum: ['ANALYSIS_COMPLETE'] },
        uncertainty: { type: 'string', minLength: 1, maxLength: 256 } }, required: ['prediction', 'uncertainty'], additionalProperties: false } } }
  }
}

const captured = request => ({ url: plan.transport + '/chat/completions', body: Buffer.from(JSON.stringify(request)) })

test('preview checks exact source, locked model settings and analysis contract', () => {
  const request = captured(sample())
  assert.deepEqual(checkFirstRequest(request, c, 'reasoned', plan, 'fixture'),
    { requestSha256: sha256(request.body), requestBytes: request.body.length, evidenceSha256: sha256(sourceFor(c)) })
  assert.throws(() => checkFirstRequest(captured(sample('Different source')), c, 'reasoned', plan, 'fixture'), /case source binding/)
  assert.throws(() => checkFirstRequest(captured({ ...sample(), seed: 2 }), c, 'reasoned', plan, 'fixture'), /locked model/)
  assert.throws(() => checkFirstRequest(request, c, 'direct', plan, 'fixture'), /locked analysis case/)
})

test('transport records one request and can never return a response', async () => {
  const probe = interceptFirstRequest()
  const request = captured(sample())
  const stopped = await Effect.runPromise(Effect.either(probe.http.postJson(request)))
  assert.equal(stopped.left.message, 'PREVIEW_STOP_BEFORE_TRANSMISSION')
  const nativeFailure = Either.left({ code: 'CONTEXT_EXECUTION_FAILED' })
  assert.ok(Buffer.from(probe.finish(nativeFailure).body).equals(request.body))
  assert.throws(() => probe.finish(Either.right(null)), /did not stop/)
  await Effect.runPromise(Effect.either(probe.http.postJson(request)))
  assert.throws(() => probe.finish(nativeFailure), /did not stop/)
})

test('second request binds the exact analysis trace and preserves the evidence frame', () => {
  const analysis = { text: rehearsalAnalysis, traceSha256: 'a'.repeat(64) }
  const request = sample()
  const lines = request.messages[0].content.split('\n')
  const packet = JSON.parse(lines[1])
  const event = canonical(eventFor(c, 'JUDGE', analysis))
  packet.event = event
  packet.frames[0].event = event
  packet.frames[0].relation.key.atomUid = 'rule:4:reasoned'
  lines[1] = JSON.stringify(packet)
  lines[lines.length - 2] = event
  request.messages[0].content = lines.join('\n')
  const fields = request.response_format.json_schema.schema.properties
  fields.prediction.enum = ['S', 'R', 'U']
  fields.uncertainty.pattern = '^EVIDENCE: (none|[0-9]+(,[0-9]+){0,4})$'
  assert.equal(checkJudgmentRequest(captured(request), c, 'reasoned', plan, 'fixture', analysis).evidenceSha256, sha256(sourceFor(c)))
  assert.throws(() => checkJudgmentRequest(captured(request), c, 'reasoned', plan, 'fixture',
    { ...analysis, traceSha256: 'b'.repeat(64) }), /judgment binding/)
})

test('scripted transport has two deterministic replies and no usage claim', async () => {
  for (const operator of ['reasoned', 'direct']) {
    const transport = rehearsalResponses(c, operator, 'fixture')
    const request = captured(sample())
    assert.throws(transport.finish, /exactly two/)
    const envelope = bytes => JSON.parse(Buffer.from(bytes).toString('utf8'))
    const read = bytes => envelope(bytes).choices[0].message.content
    const first = await Effect.runPromise(transport.http.postJson(request))
    assert.deepEqual(JSON.parse(read(first)), { prediction: 'ANALYSIS_COMPLETE', uncertainty: rehearsalAnalysis })
    const second = await Effect.runPromise(transport.http.postJson(request))
    assert.equal(envelope(second).usage, undefined)
    assert.deepEqual(JSON.parse(read(second)), {
      prediction: operator === 'reasoned' ? 'U' : JSON.stringify({ relation: 'INSUFFICIENT', decision: 'ANSWER' }),
      uncertainty: 'EVIDENCE: none'
    })
    assert.equal(transport.finish().length, 2)
    await assert.rejects(Effect.runPromise(transport.http.postJson(request)), /extra stage/)
    assert.throws(transport.finish, /exactly two/)
  }
})
