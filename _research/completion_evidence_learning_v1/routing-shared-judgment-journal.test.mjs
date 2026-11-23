import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openSharedJudgmentJournal } from './routing-shared-judgment-journal.mjs'

const registration = {
  endpoint: 'http://fixture.invalid/chat/completions', model: 'fixture', planSha256: 'a'.repeat(64),
  maxOutputTokens: 4, maximumTokensPerGroup: 10, maximumTotalTokens: 21,
  schedule: [{ arm: 'shared', mode: 'ANALYZE', caseId: 'case-1' },
    { arm: 'reasoned', mode: 'JUDGE', caseId: 'case-1' }, { arm: 'direct', mode: 'JUDGE', caseId: 'case-1' }]
}
const request = content => ({ url: registration.endpoint, body: Buffer.from(JSON.stringify({
  model: registration.model, max_tokens: registration.maxOutputTokens, messages: [{ role: 'user', content }]
})) })
const response = Buffer.from(JSON.stringify({ usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } }))
const hooks = send => ({
  measure: () => ({ count: 3, max_model_len: 10 }),
  confirmScope: () => {},
  send
})
const setup = async t => {
  const root = await mkdtemp(join(tmpdir(), 'shared-judgment-journal-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return join(root, 'ledger')
}

test('completed responses replay exact request bytes and only new requests reach dispatch', async t => {
  const dir = await setup(t)
  const calls = []
  const options = hooks((_request, episode) => { calls.push(episode.arm); return response })
  const start = await openSharedJudgmentJournal(dir, registration, options)
  assert.deepEqual(await start.postJson(request('analysis')), response)
  assert.deepEqual(await start.postJson(request('first judgment')), response)
  const resumed = await openSharedJudgmentJournal(dir, registration, options)
  assert.equal(resumed.previous.observedResponses, 2)
  await assert.rejects(resumed.postJson(request('rewritten analysis')), /exact recorded completion request/)
  await assert.rejects(resumed.postJson({ ...request('analysis'), url: 'http://wrong.invalid' }), /outside the registered scope/)
  assert.deepEqual(resumed.counts(), { replayed: 0, dispatched: 0 })
  assert.deepEqual(await resumed.postJson(request('analysis')), response)
  assert.deepEqual(await resumed.postJson(request('first judgment')), response)
  assert.deepEqual(await resumed.postJson(request('second judgment')), response)
  assert.deepEqual(resumed.counts(), { replayed: 2, dispatched: 1 })
  const complete = await openSharedJudgmentJournal(dir, registration, hooks(() => assert.fail('unexpected dispatch')))
  assert.equal(complete.previous.complete, true)
  for (const content of ['analysis', 'first judgment', 'second judgment']) {
    assert.deepEqual(await complete.postJson(request(content)), response)
  }
  await assert.rejects(complete.postJson(request('fourth request')), /outside the registered scope/)
  assert.deepEqual(complete.counts(), { replayed: 3, dispatched: 0 })
  assert.deepEqual(calls, ['shared', 'reasoned', 'direct'])
})

test('unresolved delivery prevents both in-process retry and a reopened journal', async t => {
  const dir = await setup(t)
  const calls = []
  const options = hooks((_request, episode) => {
    calls.push(episode.arm)
    if (episode.arm === 'reasoned') throw new Error('Delivery acknowledgement lost')
    return response
  })
  const start = await openSharedJudgmentJournal(dir, registration, options)
  await start.postJson(request('analysis'))
  await assert.rejects(start.postJson(request('first judgment')), /Delivery acknowledgement lost/)
  await assert.rejects(start.postJson(request('first judgment')), /remains unresolved/)
  await assert.rejects(openSharedJudgmentJournal(dir, registration, options), /delivery remains unresolved/)
  assert.deepEqual((await readdir(dir)).sort(), ['0001-intent.json', '0001-response.json', '0002-intent.json'])
  assert.deepEqual(calls, ['shared', 'reasoned'])
})

test('preserved prefix rejects a revised plan and cannot leak into a differently ordered run', async t => {
  const dir = await setup(t)
  const options = hooks(() => response)
  const start = await openSharedJudgmentJournal(dir, registration, options)
  await start.postJson(request('analysis'))
  await start.postJson(request('first judgment'))
  const [analysis, first, second] = registration.schedule
  await assert.rejects(openSharedJudgmentJournal(dir, {
    ...registration, planSha256: 'b'.repeat(64), schedule: [analysis, second, first]
  }, options), /differs from the registered episode/)
  assert.equal((await readdir(dir)).length, 4)
})

test('transport callbacks cannot mutate the durable request bytes', async t => {
  const dir = await setup(t)
  const original = request('analysis')
  const options = {
    measure: body => { body.fill(0); return { count: 3, max_model_len: 10 } },
    confirmScope: (_episode, scoped) => { assert.deepEqual(scoped, original); scoped.body.fill(0) },
    send: outbound => { assert.deepEqual(outbound, original); outbound.body.fill(0); return response }
  }
  const start = await openSharedJudgmentJournal(dir, registration, options)
  await start.postJson(original)
  const resumed = await openSharedJudgmentJournal(dir, registration, hooks(() => assert.fail('unexpected dispatch')))
  assert.deepEqual(await resumed.postJson(original), response)
})
