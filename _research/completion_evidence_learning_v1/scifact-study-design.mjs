/** Outcome-free feasibility for the existing fixed SciFact design. */
import { Effect } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js'
import { renderContextPrompt } from '../../src/hswm/effect-runtime/dist/semantic-context-presentation-domain.js'
import { pairedQualityBound } from './binomial-confidence.mts'
import { canonical, sha256 } from './domain.mts'
import { arms, describeEfficacyDesign } from './efficacy-certificate.mts'
import { sourceFor } from './judgment-domain.mts'
import { need } from './run.mjs'
import { documentAuditCensus, documentObservationBounds, documentStudyFeatures, initializeDocumentStudy,
  prepareDocumentStudyContext, presentationForDocumentOperator, stageCaseSource } from './scifact-document-study.mjs'

export const maximumReachabilityTraining = 8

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
  const { groups, alphaPerBound, qualityMethod, costMethod, variableTokenErrorRadius, minimumVariableTokenErrorRadius } = summary
  const training = study.plan.schedule.filter(row => row.mode === 'TRAIN').length
  const maximumCalls = training + arms.length * groups
  const availableAuditGroups = available.report.disjointCandidateGroups - training
  const minimumAuditGroupsAtTies = minimumGroupsAtTies(qualityMethod, alphaPerBound, design.noninferiorityMargin)
  const requiredOutputCeilings = maximumCalls * maxOutputTokens
  const maxIdenticalPromptSavings = (1 - design.minimumTokenReduction) * maxOutputTokens
  const auditCensus = documentAuditCensus(study)
  return {
    status: 'OFFLINE_DESIGN_PREVIEW', actualProviderCalls: 0,
    sourceLockSha256: available.report.sourceLockSha256, poolSha256: available.report.candidateGroupsSha256,
    studyPlanSha256: study.planSha256, training, auditGroups: groups, availableAuditGroups,
    ...(auditCensus ? { auditCensus } : {}),
    observations: documentObservationBounds(study),
    quality: { method: qualityMethod, alphaPerBound, noninferiorityMargin: design.noninferiorityMargin,
      lowerAtTies: zeroQuality(qualityMethod, groups, alphaPerBound), minimumAuditGroupsAtTies,
      minimumFitsAvailablePool: minimumAuditGroupsAtTies !== null && minimumAuditGroupsAtTies <= availableAuditGroups },
    budget: { maximumCalls, maxOutputTokens, maximumTotalTokens, requiredOutputCeilings,
      admitsOutputCeilings: maximumTotalTokens >= requiredOutputCeilings && design.maximumEvaluationTokensPerGroup > maxOutputTokens },
    cost: { method: costMethod, minimumTokenReduction: design.minimumTokenReduction, maximumEvaluationTokensPerGroup: design.maximumEvaluationTokensPerGroup,
      variableTokenErrorRadius, minimumVariableTokenErrorRadius, maxIdenticalPromptSavings,
      impossibleWithIdenticalPromptsAndMatchedStageCosts: maxIdenticalPromptSavings <= minimumVariableTokenErrorRadius }
  }
}

/** Evaluate every binary TRAIN outcome path with the actual shared document policy. */
export const previewDocumentActivation = (native, runtime, study, design, maxOutputTokens) => Effect.gen(function* () {
  const items = new Map(study.cases.map(item => [item.id, item]))
  const training = study.plan.schedule.filter(row => row.mode === 'TRAIN').map(row => items.get(row.id))
  const audit = study.plan.schedule.filter(row => row.mode === 'AUDIT').map(row => items.get(row.id))
  yield* need(training.length > 0 && training.length <= maximumReachabilityTraining && audit.length > 0 &&
    training.every(Boolean) && audit.every(Boolean), 'Activation reachability needs one to eight TRAIN cases and registered AUDIT cases')
  const initialKey = yield* initializeDocumentStudy(native, runtime, study)
  const sample = audit[0]
  const document = yield* stageCaseSource(native, runtime, sample)
  const snapshot = yield* runtime.snapshot
  const atom = snapshot.canonical.atoms.find(atom => canonical(atom.key) === canonical(document.key))
  yield* need(atom?.content.sha256 === document.sha256, 'Reference document is absent from the native graph')
  const event = native.contextJson({ contract: 'hswm-document-activation-event/v1', question: sample.question,
    source: { role: 'evidence', key: atom.key, owner: atom.responsibilityOwner, content: atom.content, contentUtf8: sourceFor(sample) } })
  const scope = yield* prepareDocumentStudyContext(native, runtime, event, study)
  const { policy: initial } = yield* native.readActivationPolicy(runtime, scope, initialKey)

  // Model presentation retains the selected program relation. Verify that distinction with literal source bytes.
  const operatorPrompts = yield* Effect.forEach(scope.spec.candidates, candidate => Effect.gen(function* () {
    const selected = yield* native.assembleSelectedSemanticContext(runtime, scope, {
      planSha256: scope.planSha256, status: 'SELECTED', candidateId: candidate.id
    })
    const prompt = yield* renderContextPrompt(selected.assembly, presentationForDocumentOperator(study, candidate.id))
    return { operator: candidate.id, promptSha256: sha256(prompt) }
  }))
  yield* need(new Set(operatorPrompts.map(item => item.promptSha256)).size === operatorPrompts.length,
    'Distinct native operators did not yield distinct model prompts')

  // The policy uses the exact claim features. The scope and event hash bind the native decision.
  const features = item => ({ ...documentStudyFeatures(item.question), eventSha256: native.contextHash(event) })
  const baseline = yield* Effect.forEach(audit, item => native.chooseActivation(scope, initial, features(item), 'EXPLOIT'))
  let paths = [{ rewards: [], trainingOperators: [], policy: initial }]
  for (const item of training) {
    const expanded = []
    for (const path of paths) {
      const input = features(item)
      const { candidateId } = yield* native.chooseActivation(scope, path.policy, input, 'EXPLORE')
      for (const reward of [0, 1]) {
        const rewards = [...path.rewards, reward]
        const evidence = sha256(canonical({ scope: 'HYPOTHETICAL_NOT_ADMITTED', caseId: item.id, rewards }))
        const policy = yield* native.updateActivation(path.policy, candidateId, input, reward, evidence)
        expanded.push({ rewards, trainingOperators: [...path.trainingOperators, candidateId], policy })
      }
    }
    paths = expanded
  }
  const { costMethod, variableTokenErrorRadius, minimumVariableTokenErrorRadius } = describeEfficacyDesign(design)
  const retained = 1 - design.minimumTokenReduction
  const scenarios = yield* Effect.forEach(paths, path => Effect.gen(function* () {
    const selections = yield* Effect.forEach(audit, item => native.chooseActivation(scope, path.policy, features(item), 'EXPLOIT'))
    const changedPrompts = selections.filter(({ candidateId }, index) => candidateId !== baseline[index].candidateId).length
    const samePrompts = audit.length - changedPrompts
    const optimisticSavings = retained * (samePrompts * maxOutputTokens + changedPrompts * design.maximumEvaluationTokensPerGroup) / audit.length
    return { rewards: path.rewards, trainingOperators: path.trainingOperators, samePrompts, changedPrompts,
      optimisticSavingsPerGroup: optimisticSavings,
      costCertificateImpossibleUnderMatchedStageCosts: optimisticSavings <= minimumVariableTokenErrorRadius }
  }))
  return { status: 'OFFLINE_BINARY_ACTIVATION_REACHABILITY', studyPlanSha256: study.planSha256, actualProviderCalls: 0,
    trainingGroups: training.length, auditGroups: audit.length, observationControlOperatorCounts: Object.fromEntries(scope.spec.candidates
      .map(({ id }) => [id, baseline.filter(item => item.candidateId === id).length])), operatorPrompts,
    costMethod, variableTokenErrorRadius, minimumVariableTokenErrorRadius, scenarios,
    ceiling: 'ENUMERATED_BINARY_REWARDS_AND_NATIVE_CHOICES; MATCHED_OBSERVATIONS_AND_STAGE_COSTS; PROVIDER_OUTPUT_CAP_ASSUMED; NO_EFFICACY_ESTIMATE' }
})
