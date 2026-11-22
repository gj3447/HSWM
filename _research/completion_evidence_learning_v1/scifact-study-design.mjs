/** Outcome-free feasibility for the existing fixed SciFact design. */
import { pairedQualityBound } from './binomial-confidence.mts'
import { arms, describeEfficacyDesign } from './efficacy-certificate.mts'
import { documentObservationBounds } from './scifact-document-study.mjs'

const zeroQuality = (method, groups, alpha) => method === 'PAIRED_BINOMIAL_IID'
  ? pairedQualityBound(0, 0, groups, alpha).lower
  : Math.max(-1, -2 * Math.sqrt(-Math.log(alpha) / (2 * groups)))

function minimumGroupsAtTies(method, alpha, margin) {
  const meets = n => zeroQuality(method, n, alpha) > -margin
  let low = 1, high = Number.MAX_SAFE_INTEGER
  if (!meets(high)) return null
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2)
    if (meets(middle)) high = middle
    else low = middle + 1
  }
  return low
}

export function previewDocumentDesign(available, study, design, maximumTotalTokens, maxOutputTokens) {
  const summary = describeEfficacyDesign(design)
  const { groups, alphaPerBound, qualityMethod, variableTokenErrorRadius } = summary
  const training = study.plan.schedule.filter(row => row.mode === 'TRAIN').length
  const maximumCalls = training + arms.length * groups
  const availableAuditGroups = available.report.disjointCandidateGroups - training
  const minimumAuditGroupsAtTies = minimumGroupsAtTies(qualityMethod, alphaPerBound, design.noninferiorityMargin)
  const requiredOutputCeilings = maximumCalls * maxOutputTokens
  const maxIdenticalPromptSavings = (1 - design.minimumTokenReduction) * maxOutputTokens
  return {
    status: 'OFFLINE_DESIGN_PREVIEW', actualProviderCalls: 0,
    sourceLockSha256: available.report.sourceLockSha256, poolSha256: available.report.candidateGroupsSha256,
    studyPlanSha256: study.planSha256, training, auditGroups: groups, availableAuditGroups,
    observations: documentObservationBounds(study),
    quality: { method: qualityMethod, alphaPerBound, noninferiorityMargin: design.noninferiorityMargin,
      lowerAtTies: zeroQuality(qualityMethod, groups, alphaPerBound), minimumAuditGroupsAtTies,
      minimumFitsAvailablePool: minimumAuditGroupsAtTies !== null && minimumAuditGroupsAtTies <= availableAuditGroups },
    budget: { maximumCalls, maxOutputTokens, maximumTotalTokens, requiredOutputCeilings,
      admitsOutputCeilings: maximumTotalTokens >= requiredOutputCeilings && design.maximumEvaluationTokensPerGroup > maxOutputTokens },
    cost: { minimumTokenReduction: design.minimumTokenReduction, maximumEvaluationTokensPerGroup: design.maximumEvaluationTokensPerGroup,
      variableTokenErrorRadius, maxIdenticalPromptSavings,
      impossibleWithIdenticalPromptsAndMatchedStageCosts: maxIdenticalPromptSavings <= variableTokenErrorRadius }
  }
}
