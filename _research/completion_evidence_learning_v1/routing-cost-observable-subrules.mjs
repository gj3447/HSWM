/** Historical finite replay of rules that do not inspect the response before choosing. */
const panels = ["primary", "trigger"]
const maximumOriginalWords = 8
const markers = /\b(?:no|not|never|without|less|more|than|higher|lower|increase(?:d)?|decrease(?:d)?)\b/i
const require = (condition, detail) => { if (!condition) throw new Error(detail) }

export function beforeDispatchFeatures(question) {
  require(typeof question === "string" && question.trim().length > 0, "Expected the original nonempty question")
  const wordCount = (question.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) ?? []).length
  const hasDigit = /\d/.test(question), hasMarker = markers.test(question)
  return { wordCount, hasDigit, hasMarker, eligible: wordCount <= maximumOriginalWords && !hasDigit && !hasMarker }
}

function pairedCases(cases, rows) {
  require(Array.isArray(cases) && Array.isArray(rows) && cases.length > 0 && cases.length === rows.length &&
    new Set(cases.map(item => item.id)).size === cases.length && new Set(rows.map(item => item.caseId)).size === rows.length,
  "Expected every original case and paired observation exactly once")
  const byId = new Map(rows.map(row => [row.caseId, row]))
  return cases.map(item => {
    const pair = byId.get(item.id)
    const features = beforeDispatchFeatures(item.question)
    require(pair && panels.includes(item.panel) && [pair.baseline, pair.routed].every(observation =>
      observation && (observation.panel === undefined || observation.panel === item.panel) &&
      Number.isSafeInteger(observation.totalTokens) && observation.totalTokens > 0 &&
      typeof observation.grounded === "boolean" && typeof observation.labelCorrect === "boolean" && observation.wireCalls === 2),
    "Pair differs from the original panel or complete measured calls")
    require(pair.baseline.operator === "reasoned" && pair.routed.operator === (features.eligible ? "direct" : "reasoned"),
      "Observed operators differ from the original pre-dispatch rule")
    return { panel: item.panel, features, baseline: pair.baseline, routed: pair.routed }
  })
}

function evaluate(pairs, selectRecordedRouter) {
  const result = Object.fromEntries(panels.map(panel => [panel, { cases: 0, direct: 0, tokens: 0, grounded: 0, labelCorrect: 0 }]))
  for (const pair of pairs) {
    const observed = selectRecordedRouter(pair) ? pair.routed : pair.baseline
    const total = result[pair.panel]
    total.cases++
    total.direct += Number(observed.operator === "direct")
    total.tokens += observed.totalTokens
    total.grounded += Number(observed.grounded)
    total.labelCorrect += Number(observed.labelCorrect)
  }
  return result
}

function report(rule, result, baseline) {
  const preservesBothQualityCounts = panels.every(panel =>
    result[panel].grounded >= baseline[panel].grounded && result[panel].labelCorrect >= baseline[panel].labelCorrect)
  const byPanel = Object.fromEntries(panels.map(panel => [panel, { ...result[panel],
    tokensSaved: baseline[panel].tokens - result[panel].tokens,
    groundedDelta: result[panel].grounded - baseline[panel].grounded,
    labelDelta: result[panel].labelCorrect - baseline[panel].labelCorrect }]))
  return { ...rule, preservesBothQualityCounts, panels: byPanel }
}

const minimumFor = (qualified, first, second) => qualified.reduce((best, candidate) =>
  candidate.panels[first].tokens < best.panels[first].tokens ||
    candidate.panels[first].tokens === best.panels[first].tokens && candidate.panels[second].tokens < best.panels[second].tokens
    ? candidate : best)

export function observedRoutingSubruleEnvelope(cases, rows) {
  const pairs = pairedCases(cases, rows)
  require(panels.every(panel => pairs.some(pair => pair.panel === panel)), "Both original panels are required")
  const baseline = evaluate(pairs, () => false)
  const actualRouter = report({}, evaluate(pairs, () => true), baseline)
  const counts = [...new Set(pairs.filter(pair => pair.features.eligible).map(pair => pair.features.wordCount))].sort((a, b) => a - b)
  // One assignment per observable class. A choice is shared across panels
  // and keeps the exact baseline response when the direct path is not used.
  const classPolicies = []
  for (let mask = 0; mask < 2 ** counts.length; mask++) {
    const directWordCounts = counts.filter((_, index) => (mask & (1 << index)) !== 0)
    const enabled = new Set(directWordCounts)
    classPolicies.push(report({ directWordCounts }, evaluate(pairs,
      pair => pair.features.eligible && enabled.has(pair.features.wordCount)), baseline))
  }
  const thresholds = Array.from({ length: maximumOriginalWords + 1 }, (_, maximumWords) =>
    report({ maximumWords }, evaluate(pairs, pair => pair.features.eligible && pair.features.wordCount <= maximumWords), baseline))
  const qualified = classPolicies.filter(policy => policy.preservesBothQualityCounts)
  return { status: "OBSERVED_PRE_DISPATCH_SUBRULE_ENVELOPE", cases: pairs.length,
    baseline, actualRouter, eligibleWordCounts: counts, thresholds,
    testedClassPolicies: classPolicies.length, qualityPreservingClassPolicies: qualified.length,
    bestForPrimary: minimumFor(qualified, "primary", "trigger"),
    bestForTrigger: minimumFor(qualified, "trigger", "primary"),
    classEffects: classPolicies.filter(policy => policy.directWordCounts.length === 1),
    inference: "EXPOSED_FINITE_COHORT_WITH_ONE_STORED_RESULT_PER_ARM; NO_DEPLOYMENT_OR_CAUSAL_CLAIM" }
}
