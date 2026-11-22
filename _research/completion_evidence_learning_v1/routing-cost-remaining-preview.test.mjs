import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Effect, Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { buildResumeQueue } from './live-routing-resume.mjs'
import { checkFirstRequest, interceptFirstRequest } from './routing-cost-remaining-preview.mjs'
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
