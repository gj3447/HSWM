import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canonical, sha256 } from './domain.mts'
import { claimSourceDigest } from './efficacy-certificate.mts'
import { sourceFor } from './judgment-domain.mts'
import { planSharedRoutingComparison } from './routing-shared-judgment-design.mjs'

const fixture = () => {
  const selected = Array.from({ length: 9 }, (_, i) => ({
    id: 'case-' + i, group: 'group-' + i, claimId: i, documentId: i, split: 'train',
    title: 'Title ' + i, question: 'Local claim ' + i, sentences: ['Local document ' + i],
    task: 'VERIFY_CLAIM', expected: { relation: 'INSUFFICIENT', decision: 'ANSWER' },
    rationales: [], labelSource: 'TEST_LOCAL_LABEL'
  }))
  const candidateGroups = selected.map(item => ({ id: item.group, cases: [
    { id: item.id, inputSha256: claimSourceDigest(item.question, sha256(sourceFor(item))) }
  ] }))
  const excludedInputDigests = []
  const report = { disjointCandidateGroups: selected.length, candidateGroupsSha256: sha256(canonical(candidateGroups)),
    excludedInputDigestsSha256: sha256(canonical(excludedInputDigests)), sourceLockSha256: 'b'.repeat(64), priorPlans: [] }
  return { report, selected, candidateGroups, excludedInputDigests }
}

test('freezes both native controls and every scheduled call with balanced order and separate reference digests', () => {
  const available = fixture()
  const design = planSharedRoutingComparison(available)
  const { plan, planSha256 } = design
  assert.deepEqual(design, planSharedRoutingComparison(available))
  assert.equal(planSha256, sha256(canonical(plan)))
  assert.deepEqual(plan.cases.map(row => row.stratum), [0, 1, 2, 3, 4, 5, 6, 7, 0])
  assert.equal(plan.schedule.length, 9 * 7)
  assert.equal(plan.budget.completionCalls, plan.schedule.length)
  assert.equal(plan.budget.allCallsOutputReservation, 9 * 7 * plan.budget.maximumOutputTokens)
  assert.equal(plan.budget.fullContextTokenCeiling, 9 * 7 * plan.budget.maximumTokensPerCall)
  for (const item of plan.cases) {
    const schedule = plan.schedule.filter(row => row.caseId === item.id)
    assert.deepEqual([...new Set(schedule.map(row => row.arm))], item.arms)
    const shared = schedule.filter(row => row.arm === 'shared')
    const independent = schedule.filter(row => row.arm === 'independent')
    assert.deepEqual(shared.map(row => [row.phase, row.operator]), [
      ['ANALYZE', 'shared'], ...item.order.map(operator => ['JUDGE', operator])
    ])
    assert.deepEqual(independent.map(row => [row.phase, row.operator]),
      item.order.flatMap(operator => [['ANALYZE', operator], ['JUDGE', operator]]))
    assert.equal(shared[0].presentation, item.analysisPresentation)
    assert.ok(independent.some(row => row.phase === 'ANALYZE' && row.presentation === item.analysisPresentation))
    assert.match(item.referenceSha256, /^[a-f0-9]{64}$/)
  }
  const rendered = JSON.stringify(plan)
  for (const text of ['Local claim', 'Local document', 'TEST_LOCAL_LABEL', 'rationales', 'INSUFFICIENT']) {
    assert.ok(!rendered.includes(text))
  }
})

test('refuses drifted inputs, exposure records, and altered screened membership', () => {
  const sourceDrift = fixture()
  sourceDrift.selected[0].sentences = ['Changed document']
  assert.throws(() => planSharedRoutingComparison(sourceDrift), /disjoint screened source groups/)
  const exposed = fixture()
  exposed.excludedInputDigests.push(exposed.candidateGroups[0].cases[0].inputSha256)
  assert.throws(() => planSharedRoutingComparison(exposed), /altered exposure screen/)
  exposed.report.excludedInputDigestsSha256 = sha256(canonical(exposed.excludedInputDigests))
  assert.throws(() => planSharedRoutingComparison(exposed), /disjoint screened source groups/)
  const reordered = fixture()
  reordered.selected.reverse()
  assert.throws(() => planSharedRoutingComparison(reordered), /disjoint screened source groups/)
})
