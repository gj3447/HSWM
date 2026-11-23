import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { canonical, sha256 } from './domain.mts'
import { buildResumeQueue, protocol, verifyCompletedRoutingContinuation } from './live-routing-resume.mjs'
import { client } from './quality-run.mjs'
import {
  dispatchIntentContract, durableCompletionHttp, measuredProviderElapsed, observeProviderUsage, providerTimingContract, providerUsageContract, publishResumeRecord,
  resumeEventName, syncCompletedRow, verifyDurableResponseUsage, verifyResumePrefix
} from './routing-cost-resume-prefix.mjs'

const arms = ['always_reasoned', 'fixed_router']
const cases = ['primary', 'trigger'].flatMap((panel, i) =>
  Array.from({ length: i === 0 ? 24 : 6 }, (_, j) => ({ id: panel + j, panel, split: 'test', question: 'Evidence here?' })))
const ids = cases.map(c => c.id)
const remaining = { always_reasoned: ids.slice(19), fixed_router: ids.slice(20) }
const queue = buildResumeQueue(cases, remaining)
const filename = fileURLToPath(new URL('./live-routing-resume.mjs', import.meta.url))
const operatorFor = item => item.arm === 'always_reasoned' ? 'reasoned' : 'direct'
const save = (path, value) => writeFile(path, JSON.stringify(value))

async function fixture(t, newPlan = false, usageAccounting = false) {
  const root = await mkdtemp(join(tmpdir(), 'hswm-resume-boundary-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'resume-events'))
  const children = {}
  for (const arm of arms) {
    const workRoot = join(root, 'continuation', arm)
    await mkdir(join(workRoot, 'rows'), { recursive: true })
    await mkdir(join(workRoot, 'wire'))
    children[arm] = { workRoot, remainingCaseIds: remaining[arm] }
  }
  const { providerTiming, dispatchIntent, providerUsage, ...legacyProtocol } = protocol
  const plan = { ...legacyProtocol, ...(newPlan ? { providerTiming, dispatchIntent } : {}),
    ...(usageAccounting ? { providerUsage } : {}), root, originalCases: cases, children, originalPrefix: protocol.prefix, expiresAt: '2026-11-01T00:00:00.000Z',
    budgetByArm: { always_reasoned: { maximumCalls: 22, maximumTokens: 125819 }, fixed_router: { maximumCalls: 20, maximumTokens: 122165 } } }
  await save(join(root, 'resume-plan.json'), plan)
  await save(join(root, 'resume-access.json'), { planSha256: sha256(await readFile(join(root, 'resume-plan.json'))),
    revoked: true, expiresAt: plan.expiresAt })
  return { root, children, verify: options => verifyResumePrefix(root, queue, children, operatorFor, options) }
}

async function writeCommitted(data, sequence, wireIds = [1, 2]) {
  const { arm, c, originalIndex } = queue[sequence]
  const operator = operatorFor(queue[sequence]), label = `${c.id}-${operator}`
  const work = data.children[arm].workRoot
  const row = { caseId: c.id, label, operator, panel: c.panel, split: c.split, wireIds,
    tokens: wireIds.length * 7, stages: wireIds.map(() => ({})) }
  const rowPath = join(work, 'rows', label + '.json')
  await save(rowPath, row)
  for (const id of wireIds) {
    const wire = join(work, 'wire', String(id))
    const request = { model: 'fixture', messages: [] }
    const response = { usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } }
    await save(wire + '-tokens.json', { count: 5 })
    await save(wire + '-request.json', request)
    await save(wire + '-request.body', request)
    await save(wire + '-response.json', { label, response, elapsedMs: 2 })
    await save(wire + '-response.body', response)
  }
  const event = { sequence, originalIndex, startUtcMs: 1, monotonicElapsedMs: 3, arm, caseId: c.id, label, operator,
    route: { selectedOperator: operator }, rowSha256: sha256(canonical(row)), reads: { nativeSubmissions: 0 } }
  const eventPath = join(data.root, 'resume-events', resumeEventName(sequence, arm, c.id))
  await save(eventPath, event)
  return { row, rowPath, event, eventPath }
}

test('a fresh process reads the exact durable checkpoint even after scope expiry', async t => {
  const data = await fixture(t)
  const run = command => promisify(execFile)(process.execPath, [filename, command, data.root], { timeout: 10000 })
  const empty = JSON.parse((await run('inspect-prefix')).stdout)
  assert.deepEqual(empty, { status: 'VERIFIED_SUFFIX_BOUNDARY', completed: 0, remaining: 21, nextOriginalIndex: 39, newCalls: 0 })
  await writeCommitted(data, 0)
  await writeCommitted(data, 1, [3, 4])
  await writeCommitted(data, 2)
  const completed = JSON.parse((await run('inspect-prefix')).stdout)
  assert.deepEqual(completed, { ...empty, completed: 3, remaining: 18, nextOriginalIndex: 42 })
  await assert.rejects(run('run'), error => /fresh scope expired or revoked/.test(JSON.parse(error.stdout).error))
})

test('out of order events, corrupt row digests and duplicate wire IDs fail closed', async t => {
  const data = await fixture(t)
  await writeCommitted(data, 2)
  await assert.rejects(data.verify(), /ordered suffix/)
  await rm(join(data.root, 'resume-events', resumeEventName(2, queue[2].arm, queue[2].c.id)))
  await rm(join(data.children[queue[2].arm].workRoot, 'rows', `${queue[2].c.id}-direct.json`))
  await rm(join(data.children[queue[2].arm].workRoot, 'wire'), { recursive: true })
  await mkdir(join(data.children[queue[2].arm].workRoot, 'wire'))
  const saved = await writeCommitted(data, 0)
  await save(saved.rowPath, { ...saved.row, tokens: 15 })
  await assert.rejects(data.verify(), /row differs from its event/)
  await save(saved.rowPath, saved.row)
  await writeCommitted(data, 1, [2, 3])
  await assert.rejects(data.verify(), /overlaps or skips/)
})

test('a crash after a row or wire write cannot advance or restart a treatment', async t => {
  const data = await fixture(t)
  const saved = await writeCommitted(data, 0)
  const wire = join(data.children.always_reasoned.workRoot, 'wire')
  await save(join(wire, '3-request.body'), { model: 'fixture' })
  await assert.rejects(data.verify(), /Request delivery remains unresolved/)
  const planPath = join(data.root, 'resume-plan.json')
  const plan = JSON.parse(await readFile(planPath))
  plan.expiresAt = '2099-01-01T00:00:00.000Z'
  plan.pins = []
  await save(planPath, plan)
  await save(join(data.root, 'resume-access.json'), { revoked: false, expiresAt: plan.expiresAt,
    planSha256: sha256(await readFile(planPath)) })
  await assert.rejects(promisify(execFile)(process.execPath, [filename, 'run', data.root], { timeout: 10000 }),
    error => /Request delivery remains unresolved/.test(JSON.parse(error.stdout).error))
  await save(join(wire, '3-response.body'), { persisted: true })
  await assert.rejects(data.verify(), /Uncommitted response bodies recorded/)
  await rm(join(wire, '3-response.body'))
  await rm(join(wire, '3-request.body'))
  await rm(saved.eventPath)
  await assert.rejects(data.verify(), /Unbound row/)
  await save(saved.eventPath, saved.event)
  await save(join(wire, '1-response.body'), { usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } })
  await assert.rejects(data.verify(), /Raw wire does not match/)
})

test('only the exact next recorded row can be inspected and published without invented timing', async t => {
  const data = await fixture(t)
  await writeCommitted(data, 0)
  const saved = await writeCommitted(data, 1, [3, 4])
  await rm(saved.eventPath)
  const inspect = command => promisify(execFile)(process.execPath, [filename, command, data.root], {
    timeout: 10000, env: { ...process.env, STORAGE_ARTIFACT_DIR: '' }
  })
  const observed = JSON.parse((await inspect('inspect-recorded-row')).stdout)
  assert.equal(observed.status, 'ROW_AWAITS_NATIVE_AUDIT')
  assert.equal(observed.completed, 1)
  assert.equal(observed.candidate.originalIndex, 40)
  assert.equal(observed.candidate.rowSha256, sha256(canonical(saved.row)))
  assert.equal(observed.newCalls, 0)
  await assert.rejects(inspect('recover-recorded-row'),
    error => /authorized managed artifact root/.test(JSON.parse(error.stdout).error))

  const before = await data.verify({ allowRecordedNext: true })
  const armRoot = data.children.always_reasoned.workRoot
  const body = join(armRoot, 'wire', '3-response.body')
  const original = await readFile(body, 'utf8')
  await writeFile(body, original + '\n')
  const changed = await data.verify({ allowRecordedNext: true })
  assert.deepEqual(changed.candidate, before.candidate)
  assert.notDeepEqual(changed.byArm.always_reasoned.wireDigests, before.byArm.always_reasoned.wireDigests)
  await writeFile(body, original)

  await save(join(armRoot, 'rows', 'extra.json'), saved.row)
  await assert.rejects(data.verify({ allowRecordedNext: true }), /Unbound row/)
  await rm(join(armRoot, 'rows', 'extra.json'))
  const event = { ...observed.candidate, route: { selectedOperator: saved.row.operator, elapsedMs: null },
    startUtcMs: null, monotonicElapsedMs: null, recoveredFrom: 'VERIFIED_EXISTING_NATIVE_ROW', reads: { nativeSubmissions: 0 } }
  await publishResumeRecord(saved.eventPath, event)
  await assert.rejects(publishResumeRecord(saved.eventPath, event), error => error.code === 'EEXIST')
  const recovered = await data.verify()
  assert.equal(recovered.events.length, 2)
  assert.deepEqual(recovered.events[1], event)
  const boundary = JSON.parse((await inspect('inspect-prefix')).stdout)
  assert.equal(boundary.nextOriginalIndex, 41)
  await save(saved.eventPath, { ...event, startUtcMs: 123 })
  await assert.rejects(data.verify(), /Event differs/)
})

test('only two complete recorded responses for the exact next treatment can enter wire replay', async t => {
  const data = await fixture(t)
  await writeCommitted(data, 0)
  const saved = await writeCommitted(data, 1, [3, 4])
  await rm(saved.eventPath)
  await rm(saved.rowPath)
  const run = command => promisify(execFile)(process.execPath, [filename, command, data.root], {
    timeout: 10000, env: { ...process.env, STORAGE_ARTIFACT_DIR: '' }
  })
  const inspected = JSON.parse((await run('inspect-recorded-wire')).stdout)
  assert.deepEqual(inspected, { status: 'WIRE_PAIR_AWAITS_NATIVE_REPLAY', completed: 1, newCalls: 0,
    candidate: { sequence: 1, originalIndex: 40, arm: 'always_reasoned', caseId: queue[1].c.id,
      operator: 'reasoned', label: saved.row.label, wireIds: [3, 4], tokens: 14, elapsedMs: 4 } })
  await assert.rejects(run('recover-recorded-wire'),
    error => /authorized managed artifact root/.test(JSON.parse(error.stdout).error))
  const recovered = await data.verify({ allowWireNext: true })
  assert.equal(recovered.byArm.always_reasoned.tokens, 28)
  assert.equal(recovered.events.length, 1)
  await assert.rejects(data.verify(), /Uncommitted response/)
  const body = join(data.children.always_reasoned.workRoot, 'wire', '4-response.body')
  await rm(body)
  await assert.rejects(data.verify({ allowWireNext: true }), /Uncommitted response/)
  await save(body, { usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } })
  const envelope = join(data.children.always_reasoned.workRoot, 'wire', '4-response.json')
  const value = JSON.parse(await readFile(envelope))
  await save(envelope, { ...value, label: 'not-the-next-treatment' })
  await assert.rejects(data.verify({ allowWireNext: true }), /Raw wire does not match/)
  await save(envelope, value)
  await publishResumeRecord(saved.rowPath, saved.row)
  const recorded = await data.verify({ allowRecordedNext: true })
  assert.equal(recorded.candidate.originalIndex, inspected.candidate.originalIndex)
  assert.equal(recorded.wireCandidate, null)
})

test('provider dispatch waits for the durable request bytes and a current scope', async t => {
  const data = await fixture(t)
  const wire = join(data.children.always_reasoned.workRoot, 'wire')
  const request = { model: 'fixture', messages: [] }
  const body = Buffer.from(JSON.stringify(request))
  const rawResponse = Buffer.from(JSON.stringify({ usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } }))
  const order = []
  const delegate = { postJson: () => Effect.sync(() => { order.push('provider'); return rawResponse }) }
  const scope = () => Effect.sync(() => order.push('scope'))
  const send = (bytes = body, verify = scope) => Effect.runPromise(
    durableCompletionHttp(wire, 1, delegate, verify).postJson({ body: bytes }))
  await save(join(wire, '1-tokens.json'), { count: 5 })
  await save(join(wire, '1-request.json'), request)
  await assert.rejects(send(), /ENOENT/)
  await writeFile(join(wire, '1-request.body'), body)
  await assert.rejects(send(Buffer.from('{}')), /Durable request bytes/)
  await assert.rejects(send(body, () => Effect.fail(new Error('expired fixture scope'))), /expired fixture scope/)
  assert.deepEqual(order, [])

  const native = durableCompletionHttp(wire, 1, delegate, scope)
  assert.ok(Buffer.from(await Effect.runPromise(native.postJson({ body }))).equals(rawResponse))
  await assert.rejects(Effect.runPromise(native.postJson({ body })), /ENOENT/)
  assert.deepEqual(order, ['scope', 'provider'])
  const stored = await writeCommitted(data, 0, [1])
  const duration = await measuredProviderElapsed(wire, 1)
  assert.ok(Number.isFinite(duration) && duration >= 0)
  const row = { ...stored.row, providerTiming: providerTimingContract, elapsedMs: duration }
  await save(stored.rowPath, row)
  await syncCompletedRow(data.children.always_reasoned.workRoot, row.label, row.wireIds, true)
  await save(stored.eventPath, { ...stored.event, rowSha256: sha256(canonical(row)) })
  assert.equal((await data.verify({ providerTiming: true })).events.length, 1)
  await assert.rejects(send(), /response already exists/)
  await writeFile(join(wire, '1-response.body'), rawResponse.toString('utf8') + '\n')
  await assert.rejects(data.verify({ providerTiming: true }), /does not bind the exact request and response/)
})

test('a read-only inspection distinguishes unarmed, unresolved, and partially recorded requests', async t => {
  const data = await fixture(t, true)
  const [next] = queue
  const wire = join(data.children[next.arm].workRoot, 'wire')
  const label = `${next.c.id}-reasoned`
  const request = { model: 'fixture', messages: [] }
  const body = Buffer.from(JSON.stringify(request))
  const response = { usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } }
  const rawResponse = Buffer.from(JSON.stringify(response))
  const marker = id => join(wire, `${id}-dispatch-intent.json`)
  const intent = id => ({ contract: dispatchIntentContract, number: id, requestSha256: sha256(body) })
  const pending = async id => {
    await save(join(wire, `${id}-tokens.json`), { count: 5 })
    await save(join(wire, `${id}-request.json`), request)
    await writeFile(join(wire, `${id}-request.body`), body)
  }
  const inspect = async () => JSON.parse((await promisify(execFile)(process.execPath,
    [filename, 'inspect-dispatch', data.root], { timeout: 10000 })).stdout)
  const expectEvidence = async (status, wireNumber, observedCalls, observedTokens) => {
    const observed = await inspect()
    assert.equal(observed.newCalls, 0)
    assert.equal(observed.completed, 0)
    assert.equal(observed.status, status)
    assert.deepEqual(observed.unfinished, { evidence: status, arm: next.arm, originalIndex: next.originalIndex,
      wireNumber, observedCalls, observedTokens, ...(status === 'FIRST_RESPONSE_ONLY' ? {} : { requestSha256: sha256(body) }) })
  }
  assert.equal((await inspect()).status, 'VERIFIED_SUFFIX_BOUNDARY')
  await pending(1)
  await expectEvidence('REQUEST_STORED_NO_DISPATCH_INTENT', 1, 0, 0)

  let scopeChecks = 0
  let providerCalls = 0
  const delegate = { postJson: () => Effect.tryPromise(async () => {
    assert.deepEqual(JSON.parse(await readFile(marker(1))), intent(1))
    providerCalls++
    return rawResponse
  }) }
  const send = verify => Effect.runPromise(durableCompletionHttp(wire, 1, delegate, verify, true).postJson({ body }))
  const revokedAfterIntent = () => ++scopeChecks === 2 ? Effect.fail(new Error('revoked after intent')) : Effect.void
  await assert.rejects(send(revokedAfterIntent), /revoked after intent/)
  assert.equal(providerCalls, 0)
  await expectEvidence('DISPATCH_INTENT_WITHOUT_RESPONSE', 1, 0, 0)
  await assert.rejects(send(() => Effect.void), /EEXIST/)
  assert.equal(providerCalls, 0)
  await assert.rejects(data.verify({ providerTiming: true, dispatchIntent: true }), /Request delivery remains unresolved/)

  // This isolated fixture knows that the failing scope check stopped before the delegate.
  await rm(marker(1))
  scopeChecks = 0
  const results = await Promise.allSettled([send(() => Effect.sync(() => scopeChecks++)), send(() => Effect.void)])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.match(String(results.find(result => result.status === 'rejected').reason), /EEXIST|response already exists/)
  assert.equal(providerCalls, 1)
  await expectEvidence('PROVIDER_RETURN_TIMING_ONLY', 1, 1, 0)
  await writeFile(join(wire, '1-response.body'), rawResponse)
  await expectEvidence('RESPONSE_BODY_AWAITS_ENVELOPE', 1, 1, 7)
  await save(join(wire, '1-response.json'), { label, elapsedMs: 2, response })
  await expectEvidence('FIRST_RESPONSE_ONLY', 2, 1, 7)

  await pending(2)
  await expectEvidence('REQUEST_STORED_NO_DISPATCH_INTENT', 2, 1, 7)
  await save(marker(2), { ...intent(2), requestSha256: '0'.repeat(64) })
  await assert.rejects(inspect(), error => /Dispatch intent does not bind the exact request/.test(JSON.parse(error.stdout).error))
  await save(marker(2), intent(2))
  await expectEvidence('DISPATCH_INTENT_WITHOUT_RESPONSE', 2, 1, 7)
  await save(join(wire, '2-provider-timing.json'), { contract: providerTimingContract, elapsedMs: 3,
    requestSha256: sha256(body), responseSha256: sha256(rawResponse) })
  await writeFile(join(wire, '2-response.body'), rawResponse)
  await save(join(wire, '2-response.json'), { label, elapsedMs: 4, response })
  const complete = await inspect()
  assert.equal(complete.status, 'WIRE_PAIR_AWAITS_NATIVE_REPLAY')
  assert.equal(complete.newCalls, 0)
  assert.equal(complete.unfinished, null)
})

test('usage reconciliation checks each component and the context independently', () => {
  const tokenizer = { count: 20, max_model_len: 25 }
  const request = { max_tokens: 5 }
  const assess = usage => observeProviderUsage(tokenizer, request, Buffer.from(JSON.stringify({ usage })))
  assert.equal(assess({ prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 }).status, 'VERIFIED')
  assert.equal(assess({ prompt_tokens: 20, completion_tokens: 0, total_tokens: 20 }).status, 'VERIFIED')
  assert.deepEqual(assess({ prompt_tokens: 20, completion_tokens: 4, total_tokens: 25 }).mismatches, ['TOKEN_SUM'])
  assert.deepEqual(assess({ prompt_tokens: 21, completion_tokens: 5, total_tokens: 26 }).mismatches, ['PROMPT_COUNT', 'CONTEXT_LIMIT'])
  assert.deepEqual(assess({ prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 }).mismatches, ['OUTPUT_LIMIT', 'CONTEXT_LIMIT'])
  assert.equal(assess({ prompt_tokens: 20, total_tokens: 22 }).status, 'PROVIDER_USAGE_UNAVAILABLE')
  assert.equal(observeProviderUsage(tokenizer, request, Buffer.from('invalid JSON')).status, 'PROVIDER_USAGE_UNAVAILABLE')
})

test('the strict suffix preserves paid wire bytes and blocks native recovery on usage mismatch', async t => {
  const [next] = queue
  const model = 'fixture'
  const p = { transport: 'http://fixture.invalid/v1', maxTokens: 4, maximumCalls: 2, maximumTokens: 100, sampling: {} }
  const tokenizer = { count: 5, max_model_len: 16 }
  const request = { url: p.transport + '/chat/completions',
    body: Buffer.from(JSON.stringify({ model, max_tokens: p.maxTokens, messages: [{ role: 'user', content: 'fixture prompt' }] })) }
  const reply = usage => Buffer.from(JSON.stringify({ usage }))
  const valid = reply({ prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 })
  const inspect = async data => JSON.parse((await promisify(execFile)(process.execPath,
    [filename, 'inspect-dispatch', data.root], { timeout: 15000 })).stdout)
  const meter = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, 'http://fixture.invalid/tokenize')
    return Response.json(tokenizer)
  })

  for (const example of [
    { captured: [], rejected: reply({ prompt_tokens: 6, completion_tokens: 2, total_tokens: 8 }),
      status: 'PROVIDER_USAGE_MISMATCH', details: ['PROMPT_COUNT'], reported: 8 },
    { captured: [valid], rejected: reply({ prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 }),
      status: 'PROVIDER_USAGE_MISMATCH', details: ['OUTPUT_LIMIT'], reported: 10 },
    { captured: [], rejected: Buffer.from('unparseable response'),
      status: 'PROVIDER_USAGE_UNAVAILABLE', details: undefined, reported: null }
  ]) {
    const data = await fixture(t, true, true)
    const work = data.children[next.arm].workRoot, wire = join(work, 'wire')
    let providerCalls = 0
    const scripted = [...example.captured, example.rejected]
    const scope = () => Effect.void
    const delegate = { postJson: () => Effect.sync(() => {
      const response = scripted[providerCalls++]
      assert.ok(response)
      return response
    }) }
    const runtime = {
      NativeAdaptiveHttpClient: durableCompletionHttp(wire, 1, delegate, scope, true, true),
      AdaptiveExecutorError: class extends Error {
        constructor({ detail }) { super(detail) }
      }
    }
    const ids = []
    const http = client(work, p, runtime, model, next.c.id + '-reasoned', ids, scope,
      (number, body, raw) => verifyDurableResponseUsage(wire, number, body, raw))
    for (const observed of example.captured) {
      assert.deepEqual(await Effect.runPromise(http.postJson(request)), observed)
    }
    await assert.rejects(Effect.runPromise(http.postJson(request)), new RegExp(example.status))
    const badNumber = example.captured.length + 1
    assert.equal(providerCalls, badNumber)
    assert.deepEqual(ids, example.captured.map((_, index) => index + 1))
    const responsePath = join(wire, badNumber + '-response.body')
    assert.deepEqual(await readFile(responsePath), example.rejected)
    await assert.rejects(readFile(join(wire, badNumber + '-response.json')), { code: 'ENOENT' })
    const receiptPath = join(wire, badNumber + '-tokens.json')
    const tokenizerBytes = await readFile(receiptPath)
    const marker = JSON.parse(await readFile(join(wire, badNumber + '-dispatch-intent.json')))
    assert.equal(marker.tokenizerSha256, sha256(tokenizerBytes))
    const result = await inspect(data)
    assert.equal(result.status, example.status)
    assert.equal(result.completed, 0)
    assert.equal(result.newCalls, 0)
    assert.equal(result.unfinished.observedCalls, badNumber)
    assert.equal(result.unfinished.observedTokens, null)
    assert.equal(result.unfinished.usage.reportedTotalTokens, example.reported)
    assert.deepEqual(result.unfinished.usage.mismatches, example.details)
    const recovery = { allowWireNext: true, providerTiming: true, dispatchIntent: true, reconcileUsage: true }
    await assert.rejects(data.verify(recovery), /Uncommitted response bodies/)
    await assert.rejects(data.verify({ ...recovery, allowRawResponse: true }), /Uncommitted response bodies/)
    if (badNumber === 2) {
      const envelope = join(wire, badNumber + '-response.json')
      await save(envelope, { label: next.c.id + '-reasoned', response: JSON.parse(example.rejected), elapsedMs: 1 })
      await assert.rejects(data.verify(recovery), /PROVIDER_USAGE_MISMATCH OUTPUT_LIMIT/)
      await rm(envelope)
    }
    await save(receiptPath, { ...tokenizer, count: tokenizer.count + 1 })
    await assert.rejects(inspect(data), error => /does not bind the exact tokenizer receipt/.test(JSON.parse(error.stdout).error))
    assert.deepEqual(await readFile(responsePath), example.rejected)
  }
  assert.equal(meter.mock.callCount(), 4)
})

test('only a complete verified first response with an untouched second slot can advance the suffix', async t => {
  const data = await fixture(t, true, true)
  const [next] = queue
  const { arm, c, originalIndex } = next
  const work = data.children[arm].workRoot, wire = join(work, 'wire')
  const label = c.id + '-reasoned'
  const request = { model: 'fixture', max_tokens: 4, messages: [] }
  const response = { model: 'fixture', usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } }
  const tokenizer = { count: 5, max_model_len: 16 }
  const requestBytes = Buffer.from(JSON.stringify(request)), responseBytes = Buffer.from(JSON.stringify(response))
  const stage = async (number, elapsedMs) => {
    const path = join(wire, String(number))
    await save(path + '-tokens.json', tokenizer)
    await save(path + '-request.json', request)
    await save(path + '-response.json', { label, response, elapsedMs })
    await writeFile(path + '-request.body', requestBytes)
    await writeFile(path + '-response.body', responseBytes)
    await save(path + '-provider-timing.json', { contract: providerTimingContract, elapsedMs,
      requestSha256: sha256(requestBytes), responseSha256: sha256(responseBytes) })
    await save(path + '-dispatch-intent.json', { contract: dispatchIntentContract, number,
      requestSha256: sha256(requestBytes), tokenizerSha256: sha256(await readFile(path + '-tokens.json')) })
  }
  await stage(1, 2)
  const strict = { providerTiming: true, dispatchIntent: true, reconcileUsage: true }
  const allow = { ...strict, allowFirstResponse: true }
  await assert.rejects(data.verify(strict), /Uncommitted response bodies/)
  await assert.rejects(data.verify({ ...allow, reconcileUsage: false }), /Uncommitted response bodies/)
  const boundary = await data.verify(allow)
  const { firstResponseCandidate: first } = boundary
  assert.deepEqual([first.sequence, first.arm, first.originalIndex, first.caseId, first.wire.number], [0, arm, originalIndex, c.id, 1])
  assert.deepEqual(first.wire.responseBody, responseBytes)
  assert.equal(boundary.byArm[arm].tokens, 7)
  assert.deepEqual(boundary.byArm[arm].wires, [1])
  assert.equal(boundary.events.length, 0)
  const nextRequest = join(wire, '2-request.body')
  await writeFile(nextRequest, requestBytes)
  await assert.rejects(data.verify(allow), /Uncommitted response bodies/)
  await save(join(wire, '2-request.json'), request)
  await save(join(wire, '2-tokens.json'), tokenizer)
  const stored = await data.verify({ ...strict, allowStoredRequest: true })
  assert.equal(stored.storedRequestCandidate.wire.number, 1)
  assert.equal(stored.storedRequestCandidate.prepared.number, 2)
  assert.deepEqual(stored.storedRequestCandidate.prepared.requestBody, requestBytes)
  assert.equal(stored.byArm[arm].tokens, 7)
  await assert.rejects(data.verify(allow), /Uncommitted response bodies/)
  const intent = join(wire, '2-dispatch-intent.json')
  await save(intent, { contract: dispatchIntentContract, number: 2, requestSha256: sha256(requestBytes),
    tokenizerSha256: sha256(await readFile(join(wire, '2-tokens.json'))) })
  await assert.rejects(data.verify({ ...strict, allowStoredRequest: true }), /Uncommitted response bodies/)
  await rm(intent)
  await stage(2, 3)
  await assert.rejects(data.verify(allow), /Uncommitted response bodies/)
  assert.equal((await data.verify({ ...strict, allowWireNext: true })).wireCandidate.tokens, 14)
  const row = { caseId: c.id, label, operator: 'reasoned', panel: c.panel, split: c.split,
    wireIds: [1, 2], replayedFirstWire: 1, tokens: 14, elapsedMs: 5, providerTiming: providerTimingContract, stages: [{}, {}] }
  const rowPath = join(work, 'rows', label + '.json')
  await save(rowPath, row)
  const eventPath = join(data.root, 'resume-events', resumeEventName(0, arm, c.id))
  const event = { sequence: 0, originalIndex, startUtcMs: null, monotonicElapsedMs: null, arm, caseId: c.id, label,
    operator: 'reasoned', route: { selectedOperator: 'reasoned', elapsedMs: null }, recoveredFrom: 'VERIFIED_FIRST_RESPONSE',
    rowSha256: sha256(canonical(row)), reads: { nativeSubmissions: 0 } }
  await save(eventPath, event)
  const complete = await data.verify(allow)
  assert.equal(complete.firstResponseCandidate, null)
  assert.equal(complete.byArm[arm].tokens, 14)
  assert.deepEqual(complete.byArm[arm].wires, [1, 2])
  await save(eventPath, { ...event, monotonicElapsedMs: 5 })
  await assert.rejects(data.verify(allow), /does not match the locked|Event differs/)
  const unlinked = { ...row }; delete unlinked.replayedFirstWire
  await save(rowPath, unlinked)
  await save(eventPath, { ...event, rowSha256: sha256(canonical(unlinked)) })
  await assert.rejects(data.verify(allow), /does not match the recorded response or request reuse/)
})

test('can dispatch an exact stored request after rechecking token IDs without rewriting its files', async t => {
  const data = await fixture(t, true, true)
  const [next] = queue, model = 'fixture'
  const p = { transport: 'http://fixture.invalid/v1', maxTokens: 4, maximumCalls: 2, maximumTokens: 100, sampling: {} }
  const work = data.children[next.arm].workRoot, wire = join(work, 'wire')
  const tokenizer = { count: 5, max_model_len: 16, tokens: [1, 2, 3, 4, 5] }
  const payload = { model, max_tokens: p.maxTokens, messages: [{ role: 'user', content: 'fixture prompt' }] }
  const body = Buffer.from(JSON.stringify(payload)), url = p.transport + '/chat/completions'
  await save(join(wire, '1-tokens.json'), tokenizer)
  await save(join(wire, '1-request.json'), payload)
  await writeFile(join(wire, '1-request.body'), body)
  const requestParts = ['1-tokens.json', '1-request.json', '1-request.body']
  const digests = await Promise.all(requestParts.map(async name => sha256(await readFile(join(wire, name)))))
  const options = { providerTiming: true, dispatchIntent: true, reconcileUsage: true, allowStoredRequest: true }
  const prefix = await data.verify(options), pending = prefix.storedRequestCandidate
  assert.equal(pending.wire, undefined)
  assert.deepEqual(pending.prepared.digests, digests)
  let counted = { ...tokenizer, tokens: [1, 2, 3, 4, 6] }, sent = 0
  const meter = t.mock.method(globalThis, 'fetch', async endpoint => {
    assert.equal(endpoint, 'http://fixture.invalid/tokenize')
    return Response.json(counted)
  })
  const reply = Buffer.from(JSON.stringify({ model, usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } }))
  const scope = () => Effect.void
  const dispatcher = { postJson: request => Effect.sync(() => {
    assert.deepEqual(request.body, body)
    ++sent
    return reply
  }) }
  const prepared = { ...pending.prepared, used: { calls: 0, tokens: 0 }, confirm: () => Effect.tryPromise(async () => {
    const snapshot = await data.verify(options)
    assert.deepEqual(snapshot.storedRequestCandidate.prepared.digests, digests)
  }) }
  const r = { NativeAdaptiveHttpClient: durableCompletionHttp(wire, 1, dispatcher, scope, true, true, prepared),
    AdaptiveExecutorError: class extends Error { constructor({ detail }) { super(detail) } } }
  const ids = []
  const http = client(work, p, r, model, next.c.id + '-reasoned', ids, scope,
    (number, request, response) => verifyDurableResponseUsage(wire, number, request, response), undefined, prepared)
  await assert.rejects(Effect.runPromise(http.postJson({ url, body: Buffer.concat([body, Buffer.from(' ')]) })), /differs from the stored/)
  assert.equal(meter.mock.callCount(), 0)
  await assert.rejects(Effect.runPromise(http.postJson({ url, body })), /Current tokenizer differs/)
  assert.equal(sent, 0)
  await assert.rejects(readFile(join(wire, '1-dispatch-intent.json')), { code: 'ENOENT' })
  counted = tokenizer
  assert.deepEqual(await Effect.runPromise(http.postJson({ url, body })), reply)
  assert.deepEqual(ids, [1])
  assert.equal(sent, 1)
  assert.deepEqual(await Promise.all(requestParts.map(async name => sha256(await readFile(join(wire, name))))), digests)
})

test('a verified raw response can restore only its envelope and retains direct timing evidence', async t => {
  const data = await fixture(t, true, true)
  const [next] = queue
  const wire = join(data.children[next.arm].workRoot, 'wire')
  const base = join(wire, '1')
  const label = next.c.id + '-reasoned'
  const request = { model: 'fixture', max_tokens: 4, messages: [{ role: 'user', content: 'compare' }] }
  const response = { model: 'fixture', usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } }
  const requestBytes = Buffer.from(JSON.stringify(request)), responseBytes = Buffer.from(JSON.stringify(response))
  await save(base + '-tokens.json', { count: 5, max_model_len: 16 })
  await save(base + '-request.json', request)
  await writeFile(base + '-request.body', requestBytes)
  await save(base + '-dispatch-intent.json', { contract: dispatchIntentContract, number: 1,
    requestSha256: sha256(requestBytes), tokenizerSha256: sha256(await readFile(base + '-tokens.json')) })
  await save(base + '-provider-timing.json', { contract: providerTimingContract, elapsedMs: 3,
    requestSha256: sha256(requestBytes), responseSha256: sha256(responseBytes) })
  const checks = { providerTiming: true, dispatchIntent: true, reconcileUsage: true }
  const options = { ...checks, allowRawResponse: true }
  await assert.rejects(data.verify(options), /uncommitted wire evidence/)
  await writeFile(base + '-response.body', responseBytes)
  const prefix = await data.verify(options), candidate = prefix.rawResponseCandidate
  assert.equal(candidate.wireNumber, 1)
  assert.equal(candidate.caseId, next.c.id)
  assert.equal(prefix.byArm[next.arm].tokens, 7)
  const [captured] = candidate.wires
  assert.deepEqual(captured.response, { label, response, elapsedMs: null, recoveredFrom: 'VERIFIED_RESPONSE_BODY' })
  assert.equal(captured.elapsedMs, 3)
  const tampered = Buffer.concat([responseBytes, Buffer.from('\n')])
  await writeFile(base + '-response.body', tampered)
  await assert.rejects(data.verify(options), /timing does not bind/)
  await writeFile(base + '-response.body', responseBytes)
  await publishResumeRecord(base + '-response.json', captured.response)
  await assert.rejects(publishResumeRecord(base + '-response.json', captured.response), { code: 'EEXIST' })
  const exact = await data.verify({ ...checks, allowFirstResponse: true })
  assert.equal(exact.firstResponseCandidate.wire.elapsedMs, 3)
  assert.equal(exact.firstResponseCandidate.wire.response.elapsedMs, null)
  assert.deepEqual(exact.firstResponseCandidate.wire.responseBody, responseBytes)
  assert.equal(exact.events.length, 0)
  assert.equal(exact.byArm[next.arm].tokens, 7)
})

test('independent completion audit requires the exact durable suffix even after scope expiry', async t => {
  const data = await fixture(t)
  const audit = () => Effect.runPromise(verifyCompletedRoutingContinuation(data.root))
  await assert.rejects(audit(), /incomplete durable suffix/)
  const nextWire = Object.fromEntries(arms.map(arm => [arm, 1]))
  for (const [sequence, item] of queue.entries()) {
    const first = nextWire[item.arm]
    await writeCommitted(data, sequence, [first, first + 1])
    nextWire[item.arm] += 2
  }
  const result = await audit()
  assert.equal(result.prefix.events.length, 21)
  assert.deepEqual(result.combined, { calls: 120, tokens: protocol.prefix.tokens + 42 * 7 })
  assert.match(result.boundarySha256, /^[0-9a-f]{64}$/)
  const derived = join(data.root, 'run-events.json')
  await save(derived, { events: result.prefix.events })
  assert.notEqual((await audit()).boundarySha256, result.boundarySha256)
  await save(derived, { events: result.prefix.events.slice(1) })
  await assert.rejects(audit(), /event summary disagrees/)
})
