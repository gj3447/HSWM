/**
 * Aggregate paired operator signals.  The decision export is label-blind; this
 * module accepts an explicit, separately supplied gold relation map only for
 * aggregate joins.  It never retains claim or source text.
 */

import {citedRefutation} from './refutation_review_queue.mjs'

const RELATIONS = ['SUPPORTED', 'REFUTED', 'INSUFFICIENT']

function emptyDistribution() {
  return Object.fromEntries(RELATIONS.map(relation => [relation, 0]))
}

function distribution(ids, goldById) {
  const result = emptyDistribution()
  for (const id of ids) {
    const relation = goldById[id]
    if (!RELATIONS.includes(relation)) throw Error(`missing or invalid gold relation for ${id}`)
    result[relation]++
  }
  return result
}

function logChoose(n, k) {
  if (k < 0 || k > n) return -Infinity
  const small = Math.min(k, n - k)
  let value = 0
  for (let i = 1; i <= small; i++) value += Math.log(n - small + i) - Math.log(i)
  return value
}

/** Exact P(X >= observed) for X ~ Hypergeometric(N, K, draws). */
export function hypergeometricUpperTail(N, K, draws, observed) {
  if (![N, K, draws, observed].every(Number.isSafeInteger) || N < 0 || K < 0 || draws < 0 || K > N || draws > N) {
    throw Error('invalid hypergeometric parameters')
  }
  const low = Math.max(0, draws - (N - K))
  const high = Math.min(draws, K)
  if (observed <= low) return 1
  if (observed > high) return 0
  const denominator = logChoose(N, draws)
  let probability = 0
  for (let x = observed; x <= high; x++) {
    probability += Math.exp(logChoose(K, x) + logChoose(N - K, draws - x) - denominator)
  }
  return Math.min(1, probability)
}

function selectedSummary(ids, allIds, goldById) {
  const values = distribution(ids, goldById)
  const population = distribution(allIds, goldById)
  const N = allIds.length, K = population.REFUTED, draws = ids.length, observed = values.REFUTED
  return {
    selected: draws,
    goldDistribution: values,
    technicalRandomSelectionNull: {
      population: N,
      populationRefuted: K,
      expectedRefuted: N ? draws * K / N : null,
      observedRefuted: observed,
      exactUpperTail: hypergeometricUpperTail(N, K, draws, observed),
      interpretation: 'fixed-size uniform-random selection null only; not a model-quality or causal-independence test',
    },
  }
}

/**
 * Conditional retention check: among already reasoned-REFUTED candidates,
 * would holding the same number at random retain at least this many true
 * refutations?  This is a technical fixed-count null, not a causal test.
 */
function conditionalRetention(eligibleIds, keptIds, goldById) {
  const eligible = new Set(eligibleIds)
  if (keptIds.some(id => !eligible.has(id))) throw Error('kept set is not a subset of the conditional denominator')
  const population = distribution(eligibleIds, goldById)
  const kept = distribution(keptIds, goldById)
  const N = eligibleIds.length, K = population.REFUTED, draws = keptIds.length, observed = kept.REFUTED
  const expectedGoldDistribution = Object.fromEntries(RELATIONS.map(relation => [
    relation, N ? draws * population[relation] / N : null,
  ]))
  return {
    conditionalDenominator: N,
    held: N - draws,
    kept: draws,
    eligibleGoldDistribution: population,
    expectedKeptGoldDistribution: expectedGoldDistribution,
    observedKeptGoldDistribution: kept,
    expectedKeptTrue: expectedGoldDistribution.REFUTED,
    expectedKeptFalse: draws - expectedGoldDistribution.REFUTED,
    observedKeptTrue: kept.REFUTED,
    observedKeptFalse: draws - kept.REFUTED,
    exactUpperTailKeptRefuted: hypergeometricUpperTail(N, K, draws, observed),
    interpretation: 'conditional fixed-count random-hold null within reasoned cited REFUTED candidates only; not a model-quality, causal, or reasoning-independence test',
  }
}

function partition(allIds, predicates) {
  const result = Object.fromEntries(Object.keys(predicates).map(key => [key, []]))
  for (const id of allIds) {
    const memberships = Object.entries(predicates).filter(([, predicate]) => predicate(id))
    if (memberships.length !== 1) throw Error(`partition invariant failed for ${id}`)
    result[memberships[0][0]].push(id)
  }
  return result
}

function modeSignal(decisions, id, arm, operator) {
  return citedRefutation(decisions[id][arm][operator])
}

function armSummary(decisions, goldById, arm, allIds) {
  const groups = partition(allIds, {
    both: id => modeSignal(decisions, id, arm, 'direct') && modeSignal(decisions, id, arm, 'reasoned'),
    directOnly: id => modeSignal(decisions, id, arm, 'direct') && !modeSignal(decisions, id, arm, 'reasoned'),
    reasonedOnly: id => !modeSignal(decisions, id, arm, 'direct') && modeSignal(decisions, id, arm, 'reasoned'),
    neither: id => !modeSignal(decisions, id, arm, 'direct') && !modeSignal(decisions, id, arm, 'reasoned'),
  })
  return {
    direct: selectedSummary(groups.both.concat(groups.directOnly), allIds, goldById),
    reasoned: selectedSummary(groups.both.concat(groups.reasonedOnly), allIds, goldById),
    intersection: selectedSummary(groups.both, allIds, goldById),
    disagreement: {
      directOnly: selectedSummary(groups.directOnly, allIds, goldById),
      reasonedOnly: selectedSummary(groups.reasonedOnly, allIds, goldById),
    },
    neither: selectedSummary(groups.neither, allIds, goldById),
    agreementAudit: agreementAudit(decisions, goldById, arm, groups.both.concat(groups.reasonedOnly), allIds),
    conditionalReasonedRetention: conditionalRetention(
      groups.both.concat(groups.reasonedOnly), groups.both, goldById,
    ),
  }
}

function agreementAudit(decisions, goldById, arm, reasonedCandidates, allIds) {
  const reasons = partition(reasonedCandidates, {
    validCitedAgreement: id => citedRefutation(decisions[id][arm].direct),
    directOther: id => decisions[id][arm].direct.category !== 'REFUTED',
    missingCertificate: id => decisions[id][arm].direct.category === 'REFUTED' &&
      decisions[id][arm].direct.certificateValid === true &&
      (!Array.isArray(decisions[id][arm].direct.indices) || decisions[id][arm].direct.indices.length === 0),
    invalidCertificate: id => decisions[id][arm].direct.category === 'REFUTED' &&
      !citedRefutation(decisions[id][arm].direct) &&
      !(decisions[id][arm].direct.certificateValid === true &&
        (!Array.isArray(decisions[id][arm].direct.indices) || decisions[id][arm].direct.indices.length === 0)),
  })
  const rawLabel = reasonedCandidates.filter(id => decisions[id][arm].direct.category === 'REFUTED')
  const directCategoryByGold = {}
  for (const category of ['SUPPORTED', 'REFUTED', 'INSUFFICIENT', 'INVALID', 'SKIPPED']) {
    const ids = reasonedCandidates.filter(id => decisions[id][arm].direct.category === category)
    if (ids.length) directCategoryByGold[category] = selectedSummary(ids, allIds, goldById)
  }
  return {
    reasonedCitedRefuted: reasonedCandidates.length,
    rawLabelAgreement: selectedSummary(rawLabel, allIds, goldById),
    validCitedAgreement: selectedSummary(reasons.validCitedAgreement, allIds, goldById),
    removed: {
      directOther: selectedSummary(reasons.directOther, allIds, goldById),
      missingCertificate: selectedSummary(reasons.missingCertificate, allIds, goldById),
      invalidCertificate: selectedSummary(reasons.invalidCertificate, allIds, goldById),
    },
    directLabelConfusionWithinReasonedCitedRefuted: directCategoryByGold,
    interpretation: 'raw label agreement ignores direct evidence validity; valid cited agreement requires nonempty, valid direct and reasoned certificates.',
  }
}

function crossArmSummary(decisions, goldById, operator, allIds) {
  const groups = partition(allIds, {
    bothArms: id => modeSignal(decisions, id, 'independent', operator) && modeSignal(decisions, id, 'shared', operator),
    independentOnly: id => modeSignal(decisions, id, 'independent', operator) && !modeSignal(decisions, id, 'shared', operator),
    sharedOnly: id => !modeSignal(decisions, id, 'independent', operator) && modeSignal(decisions, id, 'shared', operator),
    neitherArm: id => !modeSignal(decisions, id, 'independent', operator) && !modeSignal(decisions, id, 'shared', operator),
  })
  return Object.fromEntries(Object.entries(groups).map(([key, ids]) => [key, selectedSummary(ids, allIds, goldById)]))
}

/**
 * Keep this scope descriptive: arms share the same historical cases and can
 * compare observed selections, but cannot identify an independent causal
 * effect of prompting/reasoning or equal underlying model quality.
 */
export function analyzeOperatorDecisions(decisions, goldById) {
  const allIds = Object.keys(decisions).sort()
  const goldIds = Object.keys(goldById).sort()
  if (JSON.stringify(allIds) !== JSON.stringify(goldIds)) throw Error('decision/gold case set mismatch')
  for (const id of allIds) {
    const row = decisions[id]
    if (typeof row?.sourceSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(row.sourceSha256)) throw Error(`missing source pin for ${id}`)
    if (typeof row?.questionSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(row.questionSha256)) throw Error(`missing question pin for ${id}`)
    for (const arm of ['independent', 'shared']) for (const mode of ['direct', 'reasoned']) {
      if (!row[arm]?.[mode]) throw Error(`missing ${arm}/${mode} signal for ${id}`)
    }
  }
  return {
    cases: allIds.length,
    populationGoldDistribution: distribution(allIds, goldById),
    byArm: {
      independent: armSummary(decisions, goldById, 'independent', allIds),
      shared: armSummary(decisions, goldById, 'shared', allIds),
    },
    crossArmByOperator: {
      direct: crossArmSummary(decisions, goldById, 'direct', allIds),
      reasoned: crossArmSummary(decisions, goldById, 'reasoned', allIds),
    },
    limitation: 'Descriptive replay of one frozen ledger. Arm overlap/disagreement and exact hypergeometric tails do not establish equal model quality, reasoning independence, causal effects, or generalization.',
  }
}
