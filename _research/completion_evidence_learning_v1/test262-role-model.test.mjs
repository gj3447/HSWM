import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { arms, readMetadata, rolePacket, selectedGoal } from './test262-role-ablation.mjs'
import { tokenizerIdentity } from './routing-cost-local-tokenizer.mjs'
import { gradeModelStudy, maskHarnessMarker, prepareModelStudy } from './test262-role-model.mjs'

const hash = text => createHash('sha256').update(text).digest('hex')
const digest = value => hash(JSON.stringify(value))
const sample = [
  '/*---\nflags: [module]\nnegative:\n  phase: parse\n  type: SyntaxError\n---*/\n$DONOTEVALUATE();\nwith (x) {}\n',
  '/*---\nflags: [noStrict]\n---*/\n// should throw is an explicit cue\nwith (x) {}\n',
]
const evidenceFixture = () => {
  const cases = [], observed = [], offlinePublicSourceTextBySha256 = {}
  const sourceLock = { revision: '0'.repeat(40) }
  for (const [index, raw] of sample.entries()) {
    const meta = readMetadata(raw), sha256 = hash(raw)
    offlinePublicSourceTextBySha256[sha256] = raw
    const presentationSha256 = hash(meta.presentation)
    const id = String(index)
    cases.push({ id, sha256, bytes: Buffer.byteLength(raw), presentationSha256,
      reference: { goal: meta.goal, outcome: meta.expected },
      arms: arms.map(arm => ({ arm, requestSha256: digest(rolePacket(meta, arm)) })) })
    observed.push({ id, sourceSha256: sha256, presentationSha256, referenceGoal: meta.goal,
      publishedParseExpectation: meta.expected, referenceOutcome: meta.expected,
      comparisons: arms.map(arm => {
        const goal = selectedGoal(rolePacket(meta, arm))
        return { arm, goal, outcome: goal === 'Module' ? 'SyntaxError' : 'PARSED' }
      }) })
  }
  const plan = { modelCalls: 0, cases, sourceLockSha256: digest(sourceLock) }
  return { schema: 'hswm-test262-role-ablation-runtime/v1', sourceLock, plan, offlinePublicSourceTextBySha256,
    measurement: { observed, retained: observed.length, planSha256: digest(plan) } }
}
const fixture = () => prepareModelStudy(evidenceFixture(), 'f'.repeat(64),
  { identity: tokenizerIdentity, historicalContextLimit: 8192 }, () => [1, 2, 3])

test('masking holds source syntax fixed, freezes arm bytes, and stratifies residual cues', () => {
  assert.equal(maskHarnessMarker(sample[0]).length, sample[0].length)
  const { plan } = fixture()
  assert.equal(plan.providerCalls, 0)
  assert.equal(plan.authorizedByThisArtifact, false)
  assert.equal(plan.budget.requests, 8)
  assert.equal(plan.budget.maxSingleContextReservation, 387)
  assert.deepEqual(plan.cues.map(row => row.cueStratum), ['NO_KNOWN_EXPLICIT_CUE', 'EXPLICIT_CUE_REMAINS'])
  assert.equal(plan.cues[0].harnessMarkerMasked, true)
  assert.ok(plan.requests.slice(0, 4).every(row => !row.requestBytes.includes('$DONOTEVALUATE')))
  assert.ok(plan.requests.every(row => !row.requestBytes.includes('negative:')))
  assert.notDeepEqual(plan.comparison[1].reference, plan.comparison[1].assigned)
  const changed = evidenceFixture()
  changed.offlinePublicSourceTextBySha256[changed.plan.cases[0].sha256] += '\n'
  assert.throws(() => prepareModelStudy(changed, 'f'.repeat(64),
    { identity: tokenizerIdentity, historicalContextLimit: 8192 }, () => [1]), /source drift/)
})

test('the evaluator splits assignment from the fixed reference and withholds unresolved costs', () => {
  const frozen = fixture(), { plan, planSha256 } = frozen
  const responses = plan.requests.map(row => {
    const output = JSON.stringify(plan.comparison[row.slot].assigned)
    return { slot: row.slot, requestSha256: row.requestSha256, status: 'RESPONSE', model: plan.profile.model,
      output, responseSha256: hash(output), usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } }
  })
  const complete = gradeModelStudy(frozen, { planSha256, entries: responses })
  assert.equal(complete.status, 'ACCOUNTED')
  assert.equal(complete.costsComparable, true)
  assert.deepEqual(complete.metrics.map(row => row.assignedCorrect), [2, 2, 2, 2])
  assert.deepEqual(complete.metrics.map(row => row.referenceCorrect), [2, 0, 1, 2])
  assert.equal(complete.metrics[1].paired.intactOnly, 2)

  const missing = gradeModelStudy(frozen, { planSha256, entries: responses.slice(1) })
  assert.equal(missing.status, 'INCOMPLETE')
  assert.equal(missing.metrics[0].paired, null)
  assert.equal(missing.metrics[0].totalProviderTokens, null)
  const denied = gradeModelStudy(frozen, { planSha256, entries: [
    { slot: 0, requestSha256: responses[0].requestSha256, status: 'DENIED_BEFORE_SEND' }, ...responses.slice(1),
  ] })
  assert.equal(denied.status, 'ACCOUNTED')
  assert.equal(denied.metrics[0].denied, 1)
  assert.equal(denied.metrics[0].totalProviderTokens, 5)

  const output = '{"goal":"Module","goal":"Module","outcome":"SyntaxError"}'
  const drift = gradeModelStudy(frozen, { planSha256, entries: [
    { ...responses[0], output, responseSha256: hash(output), usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } },
    ...responses.slice(1),
  ] })
  assert.equal(drift.metrics[0].invalidOutput, 1)
  assert.equal(drift.costsComparable, false)
  assert.throws(() => gradeModelStudy(frozen, { planSha256, entries: [...responses, responses[1]] }), /duplicate response slot/)
  assert.throws(() => gradeModelStudy(frozen, { planSha256, entries: [{ ...responses[0], requestSha256: '0'.repeat(64) }] }), /invalid|Invalid/)
})
