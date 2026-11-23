import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { sha256, canonical } from './domain.mts'
import { registerRoutingComparison } from './routing-shared-judgment-comparison.mjs'
import { createDocumentWireLedger, inspectDocumentWire, openDocumentWireContinuation } from './scifact-wire-ledger.mjs'

const stage = (arm, phase, operator) => ({ caseId: 'case-1', arm, phase, operator })
const schedule = [
  stage('independent', 'ANALYZE', 'direct'), stage('independent', 'JUDGE', 'direct'),
  stage('independent', 'ANALYZE', 'reasoned'), stage('independent', 'JUDGE', 'reasoned'),
  stage('shared', 'ANALYZE', 'shared'), stage('shared', 'JUDGE', 'reasoned'), stage('shared', 'JUDGE', 'direct')
]
const plan = { contract: 'hswm-shared-routing-comparison/v1', schedule, budget: {
  completionCalls: 7, maximumOutputTokens: 4, maximumTokensPerCall: 16, fullContextTokenCeiling: 112
} }
const exact = value => ({ plan: value, planSha256: sha256(canonical(value)) })
const register = maximum => registerRoutingComparison(exact(plan), maximum)
const response = Buffer.from(JSON.stringify({ usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } }))
const request = Buffer.from('{"model":"fixture"}')
const tokenize = { count: 3, max_model_len: 16 }
const allow = async () => {}
const write = (writer, entry, send = async () => response) => writer.capture(entry, request, tokenize, allow, send)

test('binds the total cap and the actual prerequisite ordinal for every judgment', () => {
  const first = register(91)
  assert.deepEqual(first.skipDependencies, [null, 1, null, 3, null, 5, 5])
  assert.notEqual(register(92).planSha256, first.planSha256)
  assert.throws(() => register(113), /cumulative token cap/)
  assert.throws(() => registerRoutingComparison({ ...exact(plan), planSha256: '0'.repeat(64) }, 91), /registered scope/)
  assert.throws(() => registerRoutingComparison(exact({ ...plan, schedule: schedule.toReversed() }), 91), /lacks its registered analysis/)
})

test('resumes through a dependency skip without dispatch and preserves the preceding spend', async t => {
  const root = await mkdtemp(join(tmpdir(), 'paired-routing-ledger-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'wire')
  const registration = register(11)
  const writer = await createDocumentWireLedger(path, registration)
  await write(writer, registration.schedule[0])
  await assert.rejects(writer.skip(registration.schedule[1], '0'.repeat(64)), /earlier response/)
  await writer.skip(registration.schedule[1], sha256(response))
  const prefix = await inspectDocumentWire(path, registration)
  assert.equal(prefix.dispatchIntents, 1)
  assert.equal(prefix.observedTokens, 5)
  assert.deepEqual(prefix.skipped.map(row => [row.number, row.skippedAfter]), [[2, 1]])
  const continued = await openDocumentWireContinuation(path, registration, prefix)
  await assert.rejects(write(continued, registration.schedule[2], () => assert.fail('unexpected dispatch')), /registered token limit/)
  assert.deepEqual(await inspectDocumentWire(path, registration), prefix)
})

test('a skip and a competing dispatch share the same exclusive ordinal', async t => {
  const root = await mkdtemp(join(tmpdir(), 'paired-routing-competition-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'wire')
  const registration = register(81)
  const writer = await createDocumentWireLedger(path, registration)
  await write(writer, registration.schedule[0])
  const prefix = await inspectDocumentWire(path, registration)
  const contender = await openDocumentWireContinuation(path, registration, prefix)
  let sends = 0
  const [a, b] = await Promise.allSettled([writer.skip(registration.schedule[1], sha256(response)),
    write(contender, registration.schedule[1], async () => { sends++; return response })])
  assert.equal([a, b].filter(result => result.status === 'fulfilled').length, 1)
  const final = await inspectDocumentWire(path, registration)
  assert.equal(final.skipped.length + sends, 1)
  assert.equal(final.observedResponses, 1 + sends)
})
