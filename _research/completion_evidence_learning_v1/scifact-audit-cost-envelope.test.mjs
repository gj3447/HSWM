import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arms, assessEfficacy, baselines, claimSourceDigest, stages } from './efficacy-certificate.mts'
import { previewAuditCost } from './scifact-audit-cost-envelope.mjs'

const design = { contract: 'hswm-paired-source-groups/v1', phase: 'CONFIRMATORY', costMethod: 'EMPIRICAL_BERNSTEIN',
  familyAlpha: 0.05, noninferiorityMargin: 0.05, minimumTokenReduction: 0.05, maximumEvaluationTokensPerGroup: 100,
  knownExposureDigests: [], groups: Array.from({ length: 3 }, (_, i) => ({ id: 'source-' + i,
    cases: [{ id: 'case-' + i, inputSha256: claimSourceDigest('claim-' + i, null) }] })) }
const maxOutputTokens = 2
const inputByArm = { parent: [48, 47, 44], observations: [29, 30, 31], learned: [31, 32, 33],
  removed: [29, 30, 31], restored: [31, 32, 33] }
const requests = arms.flatMap(arm => design.groups.map((group, i) => ({ arm, caseId: group.cases[0].id,
  inputTokens: inputByArm[arm][i], reservedTokens: inputByArm[arm][i] + maxOutputTokens })))
const stageTokens = Object.fromEntries(arms.map(arm => [arm, Object.fromEntries(stages.map(stage => [
  stage, stage === 'acquisition' && arm !== 'parent' ? 4 : 0
]))]))

test('output bounds enclose both registered cost methods across all small matched output assignments', () => {
  const designSha256 = 'a'.repeat(64)
  const retained = 1 - design.minimumTokenReduction
  const cases = new Map(design.groups.map(group => [group.cases[0].id, group.cases[0].inputSha256]))
  for (const costMethod of ['HOEFFDING', 'EMPIRICAL_BERNSTEIN']) {
    const registered = { ...design, costMethod }
    const preview = previewAuditCost(registered, requests, stageTokens, maxOutputTokens)
    assert.equal(preview.status, 'CONDITIONAL_COST_BOUNDS')
    assert.equal(preview.comparisons[0].observedTokenTargetRuledOut, false)
    assert.equal(preview.comparisons[1].observedTokenTargetRuledOut, true)
    assert.ok(preview.comparisons.every(pair => pair.declaredCostBoundRuledOut))
    assert.equal(preview.armCosts.find(cost => cost.arm === 'learned').knownStageTokens, 4)
    for (const [index, baseline] of baselines.entries()) {
      const predicted = preview.comparisons[index]
      const extremes = { minimum: Infinity, maximum: -Infinity }
      for (let assignment = 0; assignment < 3 ** 6; assignment++) {
        let remaining = assignment
        const rows = requests.map(({ arm, caseId, inputTokens }) => {
          const compared = arm === baseline || arm === 'learned'
          const output = compared ? remaining % 3 : 0
          if (compared) remaining = Math.floor(remaining / 3)
          return { arm, caseId, inputSha256: cases.get(caseId), outcome: 'OBSERVED',
            correct: true, evaluationTokens: inputTokens + output }
        })
        const outcome = assessEfficacy(registered, designSha256, { designSha256, rows, stageTokens })
        const base = outcome.armTotals.find(cost => cost.arm === baseline).totalTokens
        const treatment = outcome.armTotals.find(cost => cost.arm === 'learned').totalTokens
        const surplus = retained * base - treatment
        extremes.minimum = Math.min(surplus, extremes.minimum)
        extremes.maximum = Math.max(surplus, extremes.maximum)
        assert.ok(outcome.comparisons[index].cost.lower <= predicted.declaredCostLowerBoundUpperPerGroup + 1e-10)
      }
      assert.deepEqual(predicted.tokenTargetSurplusWithKnownStages, extremes)
    }
  }
})

test('audited acquisition is mandatory and omitted external stages stay explicit', () => {
  const missing = { ...stageTokens, learned: { ...stageTokens.learned, validation: null } }
  const preview = previewAuditCost(design, requests, missing, maxOutputTokens)
  assert.deepEqual(preview.armCosts.find(cost => cost.arm === 'learned').missingStages, ['validation'])
  assert.ok(preview.comparisons.every(row => row.omittedStageBasis === 'EXCLUDES_OMITTED_STAGE_COSTS'))
  const unknown = { ...missing, learned: { ...missing.learned, acquisition: null } }
  assert.equal(previewAuditCost(design, requests, unknown, maxOutputTokens).status, 'TRAIN_USAGE_UNRESOLVED')
  assert.throws(() => previewAuditCost(design, requests.slice(1), stageTokens, maxOutputTokens), /Missing audit request/)
  assert.throws(() => previewAuditCost(design, [...requests, requests[0]], stageTokens, maxOutputTokens), /duplicate/)
  const wrong = [{ ...requests[0], reservedTokens: requests[0].inputTokens }, ...requests.slice(1)]
  assert.throws(() => previewAuditCost(design, wrong, stageTokens, maxOutputTokens), /registered output ceiling/)
})

test('uneven paired prompt costs can rule out the registered bound even with favorable outputs', () => {
  const groups = Array.from({ length: 32 }, (_, index) => ({
    id: 'varied-source-' + index,
    cases: [{ id: 'varied-case-' + index, inputSha256: claimSourceDigest('varied-claim-' + index, null) }]
  }))
  const registered = { ...design, groups }
  const overhead = Object.fromEntries(arms.map(arm => [arm, Object.fromEntries(stages.map(stage => [stage, 0]))]))
  const inputByGroup = groups.flatMap((group, index) => arms.map(arm => {
    const inputTokens = arm === 'learned' ? (index % 2 === 0 ? 6 : 24) : 96
    return { arm, caseId: group.cases[0].id, inputTokens, reservedTokens: inputTokens + maxOutputTokens }
  }))
  const preview = previewAuditCost(registered, inputByGroup, overhead, maxOutputTokens)
  const designSha256 = 'a'.repeat(64)
  const measuredRows = inputByGroup.map(({ arm, caseId, inputTokens }) => ({
    arm, caseId, inputSha256: groups.find(group => group.cases[0].id === caseId).cases[0].inputSha256,
    outcome: 'OBSERVED', correct: true, evaluationTokens: inputTokens + (arm === 'learned' ? 0 : maxOutputTokens)
  }))
  const measured = assessEfficacy(registered, designSha256, { designSha256, rows: measuredRows, stageTokens: overhead })
  for (const [index, comparison] of preview.comparisons.entries()) {
    assert.equal(comparison.observedTokenTargetRuledOut, false)
    assert.equal(comparison.declaredCostBoundRuledOut, true)
    assert.ok(comparison.varianceAdjustmentPerGroup > 0)
    assert.ok(comparison.declaredCostLowerBoundUpperPerGroup + comparison.varianceAdjustmentPerGroup > 0)
    const slack = comparison.declaredCostLowerBoundUpperPerGroup - measured.comparisons[index].cost.lower
    assert.ok(slack >= 0 && slack < 1e-9)
  }
})
