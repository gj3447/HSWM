import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { sha256 } from './domain.mts'
import { documentWireSchedule } from './scifact-document-controls.mjs'
import { createDocumentWireLedger, inspectDocumentWire, openDocumentWireContinuation, publishCompletionRecord,
  readRecordedDocumentResponse, verifyDocumentWireAudit } from './scifact-wire-ledger.mjs'

const training = { arm: 'learned', mode: 'TRAIN', caseId: 'train-a' }
const heldout = { arm: 'parent', mode: 'AUDIT', caseId: 'audit-a' }
const registration = { planSha256: 'a'.repeat(64), schedule: [training, heldout], maxOutputTokens: 16,
  maximumTokensPerGroup: 50, maximumTotalTokens: 100 }
const tokenized = { count: 10, max_model_len: 100 }
const body = Buffer.from('{"messages":[]}\n')
const reply = Buffer.from('{"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n')
const allow = async () => {}
const offline = async () => { throw new Error('Fixture cannot contact a provider') }

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'hswm-scifact-wire-ledger-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return join(directory, 'wire')
}

test('a fresh process reads the received response and the unresolved completion after interruption', async t => {
  const path = await fixture(t)
  const execute = promisify(execFile)
  const script = `const { createDocumentWireLedger, inspectDocumentWire } = await import(process.argv[1]);
    const path = process.argv[2], plan = JSON.parse(process.argv[3]);
    const body = Buffer.from(process.argv[4], 'base64'), reply = Buffer.from(process.argv[5], 'base64');
    const meter = await createDocumentWireLedger(path, plan);
    const tokenize = { count: 10, max_model_len: 100 };
    await meter.capture(plan.schedule[0], body, tokenize, async () => {}, async () => reply);
    await meter.capture(plan.schedule[1], body, tokenize, async () => {}, async bytes => {
      const prefix = await inspectDocumentWire(path, plan);
      if (!bytes.equals(body) || prefix.dispatchIntents !== 2 || prefix.observedResponses !== 1) process.exit(79);
      process.exit(78);
    });`;
  await assert.rejects(execute(process.execPath, ['--input-type=module', '-e', script,
    new URL('./scifact-wire-ledger.mjs', import.meta.url).href, path, JSON.stringify(registration), body.toString('base64'), reply.toString('base64')]),
  error => error.code === 78)
  const prefix = await inspectDocumentWire(path, registration)
  assert.equal(prefix.status, 'COMPLETION_DELIVERY_UNRESOLVED')
  assert.equal(prefix.dispatchIntents, 2)
  assert.equal(prefix.observedResponses, 1)
  assert.equal(prefix.observedTokens, 15)
  assert.equal(prefix.newCalls, 0)
  assert.deepEqual(prefix.unresolved, { ...heldout, number: 2, requestSha256: sha256(body) })
  assert.equal(prefix.attempts[0].responseSha256, sha256(reply))
  await assert.rejects(createDocumentWireLedger(path, registration), { code: 'EEXIST' })
  await assert.rejects(openDocumentWireContinuation(path, registration, prefix), /delivery remains unresolved/)
  assert.deepEqual(await inspectDocumentWire(path, registration), prefix)
})

test('a complete provider ledger binds schedule, request bytes, response bytes and usage across the native audit', async t => {
  const path = await fixture(t)
  const meter = await createDocumentWireLedger(path, registration)
  assert.throws(() => meter.checkEpisode(heldout), /registered episode order/)
  await assert.rejects(meter.capture(training, body, { count: 60, max_model_len: 100 }, allow, offline), /registered token limit/)
  assert.equal((await inspectDocumentWire(path, registration)).dispatchIntents, 0)
  await meter.capture(training, body, tokenized, allow, async () => reply)
  await meter.capture(heldout, body, tokenized, allow, async () => reply)
  const result = await inspectDocumentWire(path, registration)
  assert.equal(result.status, 'ALL_COMPLETION_RESPONSES_RECORDED')
  assert.equal(result.complete, true)
  assert.equal(result.observedTokens, 30)
  verifyDocumentWireAudit(result, [...result.attempts].reverse())
  assert.throws(() => verifyDocumentWireAudit(result, [result.attempts[0], { ...result.attempts[1], requestSha256: '0'.repeat(64) }]),
    /exact request, response and usage/)
  const file = join(path, '0002-response.json')
  const altered = JSON.parse(await readFile(file, 'utf8'))
  await chmod(file, 0o600)
  await writeFile(file, JSON.stringify({ ...altered, body: Buffer.from('{}').toString('base64') }))
  await chmod(file, 0o400)
  await assert.rejects(inspectDocumentWire(path, registration), /differs from its digest/)
})

test('an empty response remains an observed response and prevents a second completion with unknown usage', async t => {
  const path = await fixture(t)
  const meter = await createDocumentWireLedger(path, registration)
  await meter.capture(training, body, tokenized, allow, async () => Buffer.alloc(0))
  const result = await inspectDocumentWire(path, registration)
  assert.equal(result.status, 'ACTUAL_USAGE_UNAVAILABLE')
  assert.equal(result.observedResponses, 1)
  assert.equal(result.unresolved, null)
  assert.equal(result.complete, false)
  assert.deepEqual(result.attempts[0].usage, { status: 'INVALID', tokens: null })
  await assert.rejects(meter.capture(heldout, body, tokenized, allow, offline), /usage remains unresolved/)
  await assert.rejects(openDocumentWireContinuation(path, registration, result), /cannot support continuation/)
  assert.deepEqual(await inspectDocumentWire(path, registration), result)
})

test('resuming carries recorded token spend into the next reservation', async t => {
  const path = await fixture(t)
  const limits = { ...registration, maximumTotalTokens: 40 }
  const writer = await createDocumentWireLedger(path, limits)
  await writer.capture(training, body, tokenized, allow, async () => reply)
  const prefix = await inspectDocumentWire(path, limits)
  assert.equal(prefix.observedTokens, 15)
  const resumed = await openDocumentWireContinuation(path, limits, prefix)
  await assert.rejects(resumed.capture(heldout, body, tokenized, allow, offline), /registered token limit/)
  assert.deepEqual(await inspectDocumentWire(path, limits), prefix)
})

test('a denied pre-dispatch authorization preserves the prefix and can resume without double dispatch', async t => {
  const path = await fixture(t)
  const writer = await createDocumentWireLedger(path, registration)
  await writer.capture(training, body, tokenized, allow, async () => reply)
  let dispatched = 0
  const send = async raw => {
    assert.deepEqual(raw, body)
    dispatched++
    return reply
  }
  await assert.rejects(writer.capture(heldout, body, tokenized,
    async () => { throw new Error('Owner scope revoked before dispatch') }, send), /Owner scope revoked/)
  assert.equal(dispatched, 0)
  await assert.rejects(writer.capture(heldout, body, tokenized, allow, send), /usage remains unresolved/)
  const prefix = await inspectDocumentWire(path, registration)
  assert.equal(prefix.status, 'COMPLETION_PREFIX_RECORDED')
  assert.equal(prefix.unresolved, null)
  assert.equal(prefix.dispatchIntents, 1)
  assert.equal(prefix.observedTokens, 15)
  assert.deepEqual(prefix.preDispatchRefusals, [{ ...heldout, number: 2, requestSha256: sha256(body) }])

  const mismatched = await openDocumentWireContinuation(path, registration, prefix)
  await assert.rejects(mismatched.capture(heldout, Buffer.from('{}'), tokenized, allow, send), /exact refused request/)
  assert.deepEqual(await inspectDocumentWire(path, registration), prefix)

  const contenders = await Promise.all([openDocumentWireContinuation(path, registration, prefix),
    openDocumentWireContinuation(path, registration, prefix)])
  const results = await Promise.allSettled(contenders.map(resumed => resumed.capture(heldout, body, tokenized, allow, send)))
  assert.equal(dispatched, 1)
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'EEXIST')
  const done = await inspectDocumentWire(path, registration)
  assert.equal(done.complete, true)
  assert.equal(done.dispatchIntents, 2)
  assert.equal(done.observedTokens, 30)
  assert.deepEqual(done.preDispatchRefusals, prefix.preDispatchRefusals)
  assert.equal(done.attempts[1].retry, 1)
  assert.deepEqual(await readRecordedDocumentResponse(path, registration, done.attempts[1], body), reply)
  verifyDocumentWireAudit(done, done.attempts)

  const conflicting = JSON.parse(await readFile(join(path, '0002-retry-0001-response.json'), 'utf8'))
  delete conflicting.retry
  await publishCompletionRecord(path, '0002-response.json', conflicting)
  await assert.rejects(inspectDocumentWire(path, registration), /Pre-dispatch refusal differs/)
})

test('two resumed writers can publish only one intent for the next episode', async t => {
  const path = await fixture(t)
  const writer = await createDocumentWireLedger(path, registration)
  await writer.capture(training, body, tokenized, allow, async () => reply)
  const prefix = await inspectDocumentWire(path, registration)
  const contenders = await Promise.all([openDocumentWireContinuation(path, registration, prefix),
    openDocumentWireContinuation(path, registration, prefix)])
  let dispatched = 0
  const outcomes = await Promise.allSettled(contenders.map(writer => writer.capture(heldout, body, tokenized, allow, async () => {
    dispatched++
    return reply
  })))
  assert.equal(dispatched, 1)
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(outcomes.find(result => result.status === 'rejected').reason.code, 'EEXIST')
  const done = await inspectDocumentWire(path, registration)
  assert.equal(done.observedResponses, 2)
  assert.equal(done.observedTokens, 30)
  await assert.rejects(openDocumentWireContinuation(path, registration, prefix), /boundary changed/)
  await assert.rejects(openDocumentWireContinuation(path, registration, done), /requires an existing incomplete completion prefix/)
})

test('records a provider budget overrun before refusing the next episode', async t => {
  const path = await fixture(t)
  const meter = await createDocumentWireLedger(path, registration)
  const overrun = Buffer.from('{"usage":{"prompt_tokens":10,"completion_tokens":45,"total_tokens":55}}')
  assert.deepEqual(await meter.capture(training, body, tokenized, allow, async () => overrun), overrun)
  const result = await inspectDocumentWire(path, registration)
  assert.equal(result.status, 'ACTUAL_TOKEN_LIMIT_EXCEEDED')
  assert.equal(result.observedTokens, 55)
  assert.equal(result.attempts[0].responseSha256, sha256(overrun))
  await assert.rejects(meter.capture(heldout, body, tokenized, allow, offline), /usage remains unresolved/)
  assert.deepEqual(await inspectDocumentWire(path, registration), result)
})

test('the registry follows the same rotating conditions as native study execution', () => {
  const recorded = documentWireSchedule([{ id: 'train-a', mode: 'TRAIN' }, { id: 'audit-a', mode: 'AUDIT' }, { id: 'audit-b', mode: 'AUDIT' }])
  assert.deepEqual(recorded[0], training)
  assert.deepEqual(recorded[1], heldout)
  assert.equal(recorded.length, 11)
  assert.deepEqual(recorded.slice(6).map(value => value.arm), ['observations', 'learned', 'removed', 'restored', 'parent'])
})

test('preserves prompt-count and output-cap mismatches before refusing continuation', async t => {
  for (const usage of [
    { prompt_tokens: 11, completion_tokens: 5, total_tokens: 16 },
    { prompt_tokens: 10, completion_tokens: 17, total_tokens: 27 }
  ]) {
    const path = await fixture(t)
    const writer = await createDocumentWireLedger(path, registration)
    const observed = Buffer.from(JSON.stringify({ usage }))
    assert.deepEqual(await writer.capture(training, body, tokenized, allow, async () => observed), observed)
    const snapshot = await inspectDocumentWire(path, registration)
    assert.equal(snapshot.status, 'ACTUAL_USAGE_DIFFERS_FROM_RESERVATION')
    assert.equal(snapshot.observedTokens, usage.total_tokens)
    assert.equal(snapshot.attempts[0].promptTokens, 10)
    assert.equal(snapshot.attempts[0].responseSha256, sha256(observed))
    await assert.rejects(writer.capture(heldout, body, tokenized, allow, offline), /usage remains unresolved/)
    await assert.rejects(openDocumentWireContinuation(path, registration, snapshot), /cannot support continuation/)
    assert.deepEqual(await inspectDocumentWire(path, registration), snapshot)
  }
})
