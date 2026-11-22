/** Finite-cohort identification bounds for an incomplete, verified routing cost trial. */

const arms = ['always_reasoned', 'fixed_router']
const panels = ['primary', 'trigger']
const need = (value, detail) => { if (!value) throw new Error(detail) }
const nonnegativeInteger = value => Number.isSafeInteger(value) && value >= 0
const sum = values => values.reduce((total, value) => total + value, 0)

function group(cases, rows, budget) {
  const byId = new Map(cases.map(row => [row.id, row]))
  const seen = new Set()
  for (const row of rows) {
    need(byId.has(row.caseId) && !seen.has(row.caseId), 'Unexpected or duplicate assessed case')
    need(nonnegativeInteger(row.tokens) && typeof row.grounded === 'boolean' && typeof row.labelCorrect === 'boolean' &&
      (!row.grounded || row.labelCorrect), 'Malformed observed cost or assessment')
    need(['NATIVE_ROW', 'ARCHIVED_WIRE_SCORE_ONLY'].includes(row.source), 'Assessment source is unknown')
    seen.add(row.caseId)
  }
  const observedTokens = sum(rows.map(row => row.tokens))
  need(nonnegativeInteger(budget) && observedTokens <= budget, 'Observed usage exceeds the declared arm token budget')
  return {
    observedTokens, remainingBudget: budget - observedTokens,
    panels: Object.fromEntries(panels.map(panel => [panel, rows.filter(row => byId.get(row.caseId).panel === panel)]))
  }
}

function qualityDifference(left, right, n, field) {
  const b = left.filter(row => row[field]).length
  const r = right.filter(row => row[field]).length
  const baselineMissing = n - left.length
  const routerMissing = n - right.length
  const observed = r - b
  return {
    baselineObservedCorrect: b, routerObservedCorrect: r,
    difference: { minimum: observed - baselineMissing, maximum: observed + routerMissing },
    routerMinusBaselineCorrectNeededFromMissing: -observed
  }
}

/**
 * Missing accuracy entries may be either correct or incorrect. Their cost is
 * nonnegative and bounded only by the exact remaining arm and shared caps.
 * Bounds describe the locked sample, without a probabilistic missingness model.
 */
export function boundRoutingPrefix(cases, observed, budgets) {
  need(Array.isArray(cases) && cases.length > 0 && new Set(cases.map(row => row.id)).size === cases.length &&
    cases.every(row => typeof row.id === 'string' && row.id.length > 0 && panels.includes(row.panel)),
  'Invalid locked cohort')
  const grouped = Object.fromEntries(arms.map(arm => {
    need(Array.isArray(observed[arm]), 'Missing assessed arm')
    return [arm, group(cases, observed[arm], budgets[arm])]
  }))
  const totalObserved = sum(arms.map(arm => grouped[arm].observedTokens))
  need(nonnegativeInteger(budgets.combined) && totalObserved <= budgets.combined, 'Observed usage exceeds the shared token budget')
  const sharedRemaining = budgets.combined - totalObserved
  const byPanel = Object.fromEntries(panels.map(panel => {
    const n = cases.filter(row => row.panel === panel).length
    const [baseline, router] = arms.map(arm => grouped[arm].panels[panel])
    const [baselineTokens, routerTokens] = [baseline, router].map(rows => sum(rows.map(row => row.tokens)))
    const [baselineFuture, routerFuture] = arms.map(arm => grouped[arm].panels[panel].length === n ? 0 :
      Math.min(sharedRemaining, grouped[arm].remainingBudget))
    const observedDifference = routerTokens - baselineTokens
    const tokenDifference = { minimum: observedDifference - baselineFuture, maximum: observedDifference + routerFuture }
    const grounded = qualityDifference(baseline, router, n, 'grounded')
    const labels = qualityDifference(baseline, router, n, 'labelCorrect')
    const possible = grounded.difference.maximum >= 0 && labels.difference.maximum >= 0 && tokenDifference.minimum < 0
    const inevitable = grounded.difference.minimum >= 0 && labels.difference.minimum >= 0 && tokenDifference.maximum < 0
    const routerIds = new Set(router.map(row => row.caseId))
    return [panel, {
      cases: n, observedPairs: baseline.filter(row => routerIds.has(row.caseId)).length,
      observed: { always_reasoned: baseline.length, fixed_router: router.length },
      unobserved: { always_reasoned: n - baseline.length, fixed_router: n - router.length },
      wireOnlyAssessments: [...baseline, ...router].filter(row => row.source === 'ARCHIVED_WIRE_SCORE_ONLY').length,
      grounded, labels,
      tokens: { baselineObserved: baselineTokens, routerObserved: routerTokens, difference: tokenDifference,
        baselineMinusRouterTokensNeededFromMissing: observedDifference + 1 },
      qualityPreservingSavings: inevitable ? 'FORCED_WITHIN_BOUNDS' : possible ? 'NOT_IDENTIFIED' : 'RULED_OUT_BY_BOUNDS'
    }]
  }))
  return {
    status: 'VERIFIED_PREFIX_BOUNDS',
    panels: byPanel,
    budget: { observedTokens: totalObserved, remainingCombinedTokens: sharedRemaining,
      remainingArmTokens: Object.fromEntries(arms.map(arm => [arm, grouped[arm].remainingBudget])) },
    inference: 'LOCKED_SAMPLE_EXTREMES_NO_MISSINGNESS_ASSUMPTION'
  }
}
