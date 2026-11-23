/** Conditional cost bounds after exact TRAIN replay, with no generated AUDIT output. */
import { arms, baselines, describeEfficacyDesign, stages } from './efficacy-certificate.mts'

const tokens = n => Number.isSafeInteger(n) && n >= 0
const require = (ok, message) => { if (!ok) throw new Error(message) }
const sum = (left, right) => {
  const total = left + right
  require(tokens(total), 'Token envelope exceeds exact integer accounting')
  return total
}

/** Tighten mean(upper) as a ceiling for mean(x) minus the variance penalty.
 * The tangent to this concave function at upper bounds its value on the box.
 * A negative slope can recover at most its magnitude times the interval width.
 */
function varianceAdjustment(upper, intervalWidth, alpha, roundingAllowance) {
  const size = upper.length
  // Center relative to the first entry to preserve small differences in large counts.
  const offsets = upper.map(value => value - upper[0])
  const meanOffset = offsets.reduce((total, offset) => total + offset, 0) / size
  const centered = offsets.map(offset => offset - meanOffset)
  const norm = Math.sqrt(centered.reduce((total, offset) => total + offset ** 2, 0))
  if (norm === 0) return 0

  const scale = Math.sqrt(2 * (Math.log(2) - Math.log(alpha)) / (size * (size - 1)))
  const maximumTangentRecovery = intervalWidth * centered.reduce((total, offset) =>
    total + Math.max(0, scale * (offset / norm) - 1 / size), 0)
  return Math.max(0, scale * norm - maximumTangentRecovery - roundingAllowance)
}

export function previewAuditCost(design, requests, stageTokens, maxOutputTokens) {
  const { groups, costMethod, alphaPerBound, minimumVariableTokenErrorRadius } = describeEfficacyDesign(design)
  require(tokens(maxOutputTokens) && maxOutputTokens > 0 && Number.isFinite(minimumVariableTokenErrorRadius),
    'Invalid audit output or inference limit')
  require(design.groups.every(group => group.cases.length === 1), 'Audit cost envelope needs one request per arm and group')
  const cases = new Set(design.groups.map(group => group.cases[0].id))
  const prompts = new Map(arms.map(arm => [arm, new Map()]))
  for (const { arm, caseId, inputTokens, reservedTokens } of requests) {
    const seen = prompts.get(arm)
    require(seen && cases.has(caseId) && !seen.has(caseId), 'Unexpected or duplicate audit request in token envelope')
    require(tokens(inputTokens) && inputTokens > 0 && reservedTokens === sum(inputTokens, maxOutputTokens),
      'Audit reservation differs from the registered output ceiling')
    seen.set(caseId, inputTokens)
  }
  require([...prompts.values()].every(seen => seen.size === groups), 'Missing audit request in token envelope')
  const basis = { costMethod, groups, maxOutputTokens, minimumVariableTokenErrorRadius,
    minimumTokenReduction: design.minimumTokenReduction, outputBasis: 'ZERO_TO_REGISTERED_OUTPUT_CAP_PER_REQUEST' }
  if (![...baselines, 'learned'].every(arm => tokens(stageTokens[arm]?.acquisition))) {
    return { ...basis, status: 'TRAIN_USAGE_UNRESOLVED', comparisons: [] }
  }

  const armCosts = arms.map(arm => {
    const inputs = [...prompts.get(arm).values()].reduce(sum, 0)
    const maximumEvaluation = sum(inputs, groups * maxOutputTokens)
    const missingStages = []
    let knownStageTokens = 0
    for (const stage of stages) {
      const cost = stageTokens[arm]?.[stage]
      if (cost === null || cost === undefined) missingStages.push(stage)
      else {
        require(tokens(cost), 'Invalid recorded stage token cost')
        knownStageTokens = sum(knownStageTokens, cost)
      }
    }
    return { arm, inputTokens: inputs, maximumEvaluationTokens: maximumEvaluation, knownStageTokens, missingStages,
      minimumWithKnownStages: sum(inputs, knownStageTokens), maximumWithKnownStages: sum(maximumEvaluation, knownStageTokens) }
  })
  const learned = armCosts.find(cost => cost.arm === 'learned')
  const retained = 1 - design.minimumTokenReduction
  const comparisons = baselines.map(baseline => {
    const control = armCosts.find(cost => cost.arm === baseline)
    const minimum = retained * control.minimumWithKnownStages - learned.maximumWithKnownStages
    const maximum = retained * control.maximumWithKnownStages - learned.minimumWithKnownStages
    const knownStageSurplusPerGroup = (retained * control.knownStageTokens - learned.knownStageTokens) / groups
    const optimisticVariableSurplusPerGroup = (retained * control.maximumEvaluationTokens - learned.inputTokens) / groups
    const roundingAllowance = 64 * Number.EPSILON * Math.max(control.maximumWithKnownStages, learned.maximumWithKnownStages)
    let varianceAdjustmentPerGroup = 0
    if (costMethod === 'EMPIRICAL_BERNSTEIN') {
      const baselinePrompts = prompts.get(baseline), learnedPrompts = prompts.get('learned')
      // Relax to the full output cap on each arm. The actual registered group limit can only narrow the box.
      const upper = [...cases].map(caseId =>
        retained * (baselinePrompts.get(caseId) + maxOutputTokens) - learnedPrompts.get(caseId))
      varianceAdjustmentPerGroup = varianceAdjustment(upper, (1 + retained) * maxOutputTokens, alphaPerBound, roundingAllowance)
    }
    const declaredCostLowerBoundUpperPerGroup = Math.max(-design.maximumEvaluationTokensPerGroup,
      optimisticVariableSurplusPerGroup - minimumVariableTokenErrorRadius - varianceAdjustmentPerGroup) + knownStageSurplusPerGroup
    return { baseline, tokenTargetSurplusWithKnownStages: { minimum, maximum }, declaredCostLowerBoundUpperPerGroup,
      varianceAdjustmentPerGroup,
      observedTokenTargetRuledOut: maximum < -roundingAllowance,
      declaredCostBoundRuledOut: declaredCostLowerBoundUpperPerGroup < -roundingAllowance / groups,
      omittedStageBasis: control.missingStages.length || learned.missingStages.length ?
        'EXCLUDES_OMITTED_STAGE_COSTS' : 'ALL_STAGES_ACCOUNTED' }
  })
  return { ...basis, status: 'CONDITIONAL_COST_BOUNDS', armCosts, comparisons }
}
