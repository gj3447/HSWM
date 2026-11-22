/** Conditional cost bounds after exact TRAIN replay, with no generated AUDIT output. */
import { arms, baselines, describeEfficacyDesign, stages } from './efficacy-certificate.mts'

const tokens = n => Number.isSafeInteger(n) && n >= 0
const require = (ok, message) => { if (!ok) throw new Error(message) }
const sum = (left, right) => {
  const total = left + right
  require(tokens(total), 'Token envelope exceeds exact integer accounting')
  return total
}

export function previewAuditCost(design, requests, stageTokens, maxOutputTokens) {
  const { groups, costMethod, minimumVariableTokenErrorRadius } = describeEfficacyDesign(design)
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
    // The estimator clips at the theoretical minimum. Its variance penalty is nonnegative.
    const declaredCostLowerBoundUpperPerGroup = Math.max(-design.maximumEvaluationTokensPerGroup,
      optimisticVariableSurplusPerGroup - minimumVariableTokenErrorRadius) + knownStageSurplusPerGroup
    const roundingAllowance = 16 * Number.EPSILON * Math.max(control.maximumWithKnownStages, learned.maximumWithKnownStages)
    return { baseline, tokenTargetSurplusWithKnownStages: { minimum, maximum }, declaredCostLowerBoundUpperPerGroup,
      observedTokenTargetRuledOut: maximum < -roundingAllowance,
      declaredCostBoundRuledOut: declaredCostLowerBoundUpperPerGroup < -roundingAllowance / groups,
      omittedStageBasis: control.missingStages.length || learned.missingStages.length ?
        'EXCLUDES_OMITTED_STAGE_COSTS' : 'ALL_STAGES_ACCOUNTED' }
  })
  return { ...basis, status: 'CONDITIONAL_COST_BOUNDS', armCosts, comparisons }
}
