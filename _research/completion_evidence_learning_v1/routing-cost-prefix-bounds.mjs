/** Finite-cohort identification bounds for an incomplete, verified routing cost trial. */

import { canonical, sha256 } from './domain.mts'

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

function classifySavings(grounded, labels, tokenDifference) {
  const possible = grounded.difference.maximum >= 0 && labels.difference.maximum >= 0 && tokenDifference.minimum < 0
  const inevitable = grounded.difference.minimum >= 0 && labels.difference.minimum >= 0 && tokenDifference.maximum < 0
  return inevitable ? 'FORCED_WITHIN_BOUNDS' : possible ? 'NOT_IDENTIFIED' : 'RULED_OUT_BY_BOUNDS'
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
    const routerIds = new Set(router.map(row => row.caseId))
    return [panel, {
      cases: n, observedPairs: baseline.filter(row => routerIds.has(row.caseId)).length,
      observed: { always_reasoned: baseline.length, fixed_router: router.length },
      unobserved: { always_reasoned: n - baseline.length, fixed_router: n - router.length },
      wireOnlyAssessments: [...baseline, ...router].filter(row => row.source === 'ARCHIVED_WIRE_SCORE_ONLY').length,
      grounded, labels,
      tokens: { baselineObserved: baselineTokens, routerObserved: routerTokens, difference: tokenDifference,
        baselineMinusRouterTokensNeededFromMissing: observedDifference + 1 },
      qualityPreservingSavings: classifySavings(grounded, labels, tokenDifference)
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

const bucketKey = (arm, panel) => canonical([arm, panel])
const caseKey = (arm, caseId) => canonical([arm, caseId])
const positiveInteger = value => nonnegativeInteger(value) && value > 0

function pendingCost(armsAndPanels, outputCap, contextLimit) {
  const treatments = sum(armsAndPanels.map(bucket => bucket.treatments))
  const firstPromptTokens = sum(armsAndPanels.map(bucket => bucket.firstPromptTokens))
  // First output is bounded by the registered cap. The second request has at least one
  // input token, and its entire usage is bounded by the historical context assumption.
  const minimum = firstPromptTokens + treatments
  const maximum = firstPromptTokens + treatments * (outputCap + contextLimit)
  need([minimum, maximum].every(nonnegativeInteger), 'Suffix token envelope exceeds exact integer accounting')
  return { treatments, firstPromptTokens, minimum, maximum }
}

/** Refine the frozen two-stage study bounds, conditional on the calibrated
 * first prompts and the observed per-call context window carrying forward.
 * Each panel still permits arbitrary missing outcomes and second requests
 * inside that window. A negative slack marks an over-budget envelope. */
export function boundRoutingSuffix(cases, observed, budgets, preview, outputCap) {
  const prefix = boundRoutingPrefix(cases, observed, budgets)
  const { remainingCombinedTokens, remainingArmTokens } = prefix.budget
  const contextLimit = preview.tokenizer?.measuredContextLimit
  const observedCalls = 2 * sum(arms.map(arm => observed[arm].length))
  need(positiveInteger(contextLimit) && positiveInteger(outputCap) && outputCap < contextLimit &&
    preview.tokenizer.calibratedWires === observedCalls && preview.status === 'SUFFIX_FIRST_REQUESTS_PREVIEWED' &&
    Array.isArray(preview.rows) && preview.rowsSha256 === sha256(canonical(preview.rows)) &&
    preview.newCalls === 0 && preview.materializedRows === 0 &&
    preview.remainingMaximumTokens === remainingCombinedTokens, 'Suffix calibration does not match the verified prefix')

  const pending = new Map()
  for (const arm of arms) {
    const seen = new Set(observed[arm].map(row => row.caseId))
    for (const item of cases.filter(row => !seen.has(row.id))) {
      pending.set(caseKey(arm, item.id), { arm, panel: item.panel })
    }
  }
  need(preview.remainingMaximumCalls === 2 * pending.size, 'Suffix call limit differs from the locked missing treatments')
  const buckets = new Map(arms.flatMap(arm => panels.map(panel =>
    [bucketKey(arm, panel), { treatments: 0, firstPromptTokens: 0 }])))
  for (const row of preview.rows) {
    const key = caseKey(row.arm, row.caseId), entry = pending.get(key)
    need(entry !== undefined && entry.panel === row.panel && positiveInteger(row.calibratedPromptTokens) &&
      row.calibratedPromptTokens <= contextLimit - outputCap,
    'Unexpected, duplicated or out-of-context first request')
    pending.delete(key)
    const bucket = buckets.get(bucketKey(row.arm, row.panel))
    bucket.treatments++
    bucket.firstPromptTokens += row.calibratedPromptTokens
  }
  need(pending.size === 0, 'Calibration omits a locked missing treatment')
  const cost = input => pendingCost(input, outputCap, contextLimit)
  const byArm = Object.fromEntries(arms.map(arm => [
    arm, { ...cost(panels.map(panel => buckets.get(bucketKey(arm, panel)))), remaining: remainingArmTokens[arm] }
  ]))
  const total = { ...cost(Object.values(byArm)), remaining: remainingCombinedTokens }
  for (const entry of [total, ...Object.values(byArm)]) entry.headroomAtMaximum = entry.remaining - entry.maximum
  const limits = [total, ...Object.values(byArm)]
  const coverage = limits.every(row => row.maximum <= row.remaining) ? 'ENTIRE_ENVELOPE_FITS' :
    limits.every(row => row.minimum <= row.remaining) ? 'PARTIAL_ENVELOPE_FITS' : 'MINIMUM_EXCEEDS_REMAINING_BUDGET'
  const contextLimits = limits.filter(row => row.treatments > 0).map(row =>
    Math.max(0, Math.floor((row.remaining - row.firstPromptTokens) / row.treatments) - outputCap))

  const basis = {
    status: 'CONDITIONAL_SUFFIX_TOKEN_ENVELOPE',
    inference: 'CALIBRATED_FIRST_INPUTS_AND_HISTORICAL_CONTEXT_LIMIT_FOR_FUTURE_COMPLETIONS',
    contextLimit, maximumOutputTokensPerCall: outputCap,
    fullEnvelopeContextLimitWithinBudget: contextLimits.length === 0 ? null : Math.min(...contextLimits),
    budget: { coverage, total, byArm }
  }
  if (coverage === 'MINIMUM_EXCEEDS_REMAINING_BUDGET') return { ...basis, panels: null, bothPanels: 'NO_COMPLETE_SUFFIX_WITHIN_BUDGET' }

  const byPanel = Object.fromEntries(panels.map(panel => {
    const [baseline, router] = arms.map(arm => {
      const local = cost([buckets.get(bucketKey(arm, panel))])
      return { ...local, maximumWithinWholeBudget: Math.min(local.maximum,
        byArm[arm].remaining - (byArm[arm].minimum - local.minimum),
        total.remaining - (total.minimum - local.minimum)) }
    })
    const { grounded, labels, tokens } = prefix.panels[panel]
    const observedDifference = tokens.routerObserved - tokens.baselineObserved
    const difference = {
      minimum: observedDifference + router.minimum - baseline.maximumWithinWholeBudget,
      maximum: observedDifference + router.maximumWithinWholeBudget - baseline.minimum
    }
    return [panel, { baseline, router, difference,
      minimumBaselineFutureForSavingsAtRouterMinimum: Math.max(baseline.minimum, observedDifference + router.minimum + 1),
      qualityPreservingSavings: classifySavings(grounded, labels, difference) }]
  }))
  // The favorable joint outcome uses each router panel at its minimum. The
  // same baseline budget must then cover the required savings in both panels.
  const rows = Object.values(byPanel)
  const neededBaseline = sum(rows.map(row => row.minimumBaselineFutureForSavingsAtRouterMinimum))
  const jointlyPossible = rows.every(row => row.qualityPreservingSavings !== 'RULED_OUT_BY_BOUNDS') &&
    neededBaseline <= byArm.always_reasoned.remaining &&
    neededBaseline <= total.remaining - byArm.fixed_router.minimum
  const bothPanels = !jointlyPossible ? 'RULED_OUT_BY_BOUNDS' :
    rows.every(row => row.qualityPreservingSavings === 'FORCED_WITHIN_BOUNDS') ? 'FORCED_WITHIN_BOUNDS' : 'NOT_IDENTIFIED'
  return { ...basis, panels: byPanel, bothPanels }
}
