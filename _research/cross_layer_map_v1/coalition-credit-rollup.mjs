/** Reconcile overlapping group credits against an archived three-rule intervention cube. */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const contract = 'hswm-coalition-credit-rollup/v1'
// A bit is a rule incidence in the original intervention cube.
const subsets = ['base', 'a', 'b', 'ab', 'c', 'ac', 'bc', 'abc']
const pairs = ['ab', 'ac', 'bc']
const digest = raw => createHash('sha256').update(raw).digest('hex')
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)
const require = (condition, detail) => { if (!condition) throw new Error(detail) }
const sum = terms => terms.reduce((total, term) => total + term.amount, 0)

export function mergeCreditViews(views) {
  const terms = new Map()
  for (const view of views) {
    for (const term of view) {
      const prior = terms.get(term.id)
      require(!prior || (prior.subset === term.subset && prior.amount === term.amount),
        'Conflicting credit for the same scoped contribution')
      terms.set(term.id, term)
    }
  }
  return [...terms.values()].sort((left, right) =>
    subsets.indexOf(left.subset) - subsets.indexOf(right.subset) || left.id.localeCompare(right.id))
}

function compareViews(views, merged) {
  const occurrences = views.flat()
  const totalWithoutMerge = sum(occurrences)
  return {
    totalWithoutMerge,
    mergedTotal: sum(merged),
    duplicateReferences: occurrences.length - merged.length,
    repeatedAbsoluteCredit: occurrences.reduce((total, term) => total + Math.abs(term.amount), 0) -
      merged.reduce((total, term) => total + Math.abs(term.amount), 0),
  }
}

export function rollupCredit(values, basis) {
  require(Object.keys(values).length === subsets.length && subsets.every(subset => values[subset] === 0 || values[subset] === 1),
    'Expected the complete binary outcome cube')
  require(hash(basis.receiptSha256) && hash(basis.scopeSha256) && hash(basis.eventSha256), 'Expected exact credit provenance')

  const terms = []
  for (const [mask, subset] of subsets.entries()) {
    const properSubsets = terms.filter((_, priorMask) => (priorMask & mask) === priorMask)
    terms.push({ id: digest(JSON.stringify([basis.receiptSha256, basis.scopeSha256, basis.eventSha256, subset])),
      subset, amount: values[subset] - sum(properSubsets) })
  }
  const lower = pairs.map(pair => {
    const mask = subsets.indexOf(pair)
    return terms.filter((_, subset) => subset > 0 && (subset & mask) === subset)
  })
  const whole = [terms.at(-1)]
  const directViews = [...lower, whole]
  const expectedEffect = values.abc - values.base
  const direct = mergeCreditViews(directViews)
  require(direct.length === terms.length - 1 && sum(direct) === expectedEffect,
    'Credit merge does not recover the full observed effect')
  const nested = Object.fromEntries(pairs.map((sharedPair, sharedIndex) => {
    const shared = lower[sharedIndex]
    const parents = lower.filter((_, index) => index !== sharedIndex)
      .map(other => mergeCreditViews([shared, other]))
    const views = [...parents, whole]
    const combined = mergeCreditViews(views)
    require(direct.length === combined.length &&
      direct.every((term, index) => term.id === combined[index].id && term.amount === combined[index].amount),
    'Nested credit differs from direct credit')
    return [sharedPair, compareViews(views, combined)]
  }))

  const pairScores = Object.fromEntries(pairs.map((pair, index) => [pair, values.base + sum(lower[index])]))
  require(pairs.every(pair => pairScores[pair] === values[pair]), 'Pair credit differs from the observed joint outcome')
  return { baseline: values.base, expectedEffect, terms: direct, pairScores,
    direct: compareViews(directViews, direct), nested }
}

export function measureCreditRollup(raw, expectedSha256) {
  require(hash(expectedSha256) && digest(raw) === expectedSha256, 'Wrong frozen coalition evidence digest')
  const archive = JSON.parse(raw)
  require(archive.contract === 'hswm-three-rule-native-coalition-outcome-check/v1' && archive.modelCalls === 0,
    'Expected the archived native Node coalition comparison')
  const { receipt, learned, activated, trainTotals } = archive.measurement
  const receiptBytes = Buffer.from(JSON.stringify(receipt))
  const receiptSha256 = digest(receiptBytes)
  const { scopeSha256, measured, choices, training } = receipt
  require(receipt.contract === 'hswm-coalition-activation-outcomes/v1' &&
    learned.evidence.mediaType === 'application/vnd.hswm.coalition-activation-outcomes-v1+json' &&
    receiptSha256 === learned.evidence.sha256 && receiptBytes.length === learned.evidence.byteLength &&
    JSON.stringify(learned.evidence) === JSON.stringify(learned.policy.coalitionOutcomeEvidence) &&
    scopeSha256 === learned.policy.scopeSha256 &&
    training.contract === 'hswm-coalition-activation-training/v1' && training.partition === 'TRAIN' &&
    choices.length === pairs.length && choices.every(({ arm }, index) => arm === pairs[index]) &&
    measured.length > 0 && measured.length === training.cases.length,
  'Archived credit does not match the learned policy and its training cases')

  const events = new Set(), traces = new Set()
  const rows = measured.map((item, index) => {
    const { eventSha256, values, interactions } = item
    const recorded = training.cases[index]
    require(!events.has(eventSha256) && eventSha256 === digest(JSON.stringify(recorded.event)) &&
      eventSha256 === item.features.eventSha256 && eventSha256 === recorded.observation.eventSha256,
    'Archived measurement differs from its exact event')
    events.add(eventSha256)
    for (const arm of subsets) {
      const pin = recorded.traces[arm]?.sha256
      require(hash(pin) && !traces.has(pin), 'Archived intervention trace is absent or duplicated')
      traces.add(pin)
    }
    const result = rollupCredit(values, { receiptSha256, scopeSha256, eventSha256 })
    require(result.terms.filter(term => term.subset.length > 1).every(term => interactions[term.subset] === term.amount),
      'Recomputed interaction differs from the archived measurement')
    return { eventSha256, ...result }
  })

  const pairTotals = Object.fromEntries(pairs.map(pair => [pair, rows.reduce((total, row) => total + row.pairScores[pair], 0)]))
  require(choices.every(({ arm, candidate }) => {
    const weight = learned.policy.arms.find(item => item.candidateId === candidate)
    return weight && weight.observations === rows.length && weight.b.length === 1 &&
      weight.b[0] === pairTotals[arm] && trainTotals[arm] === pairTotals[arm]
  }), 'Recovered pair scores differ from the durable W')
  const highest = Math.max(...Object.values(pairTotals))
  const bestCandidates = choices.filter(choice => pairTotals[choice.arm] === highest).map(choice => choice.candidate)
  const observedSelections = [...new Set(activated.map(row => row.chosen))]
  require(observedSelections.length > 0 && observedSelections.every(candidate => bestCandidates.includes(candidate)),
    'Recovered pair scores disagree with the archived next selections')
  const byLayout = select => {
    const comparisons = rows.map(select)
    return {
      totalWithoutMerge: comparisons.reduce((total, row) => total + row.totalWithoutMerge, 0),
      mergedTotal: comparisons.reduce((total, row) => total + row.mergedTotal, 0),
      casesWithWrongTotal: comparisons.filter((item, index) => item.totalWithoutMerge !== rows[index].expectedEffect).length,
      repeatedAbsoluteCredit: comparisons.reduce((total, row) => total + row.repeatedAbsoluteCredit, 0),
    }
  }
  return {
    contract, status: 'ARCHIVED_CREDIT_ROLLUP_REPLAYED', sourceEvidenceSha256: expectedSha256,
    sourceRuntimeRevision: archive.runtimeCommit, receiptSha256, scopeSha256, modelCalls: 0,
    events: rows.length, distinctTraces: traces.size,
    observedEffectTotal: rows.reduce((total, row) => total + row.expectedEffect, 0),
    direct: byLayout(row => row.direct),
    nested: Object.fromEntries(pairs.map(pair => [pair, byLayout(row => row.nested[pair])])),
    pairTotals,
    archivedPolicyKey: learned.key, observedSelections, rows,
  }
}

if (import.meta.main) {
  const [filename, pin, output, ...extra] = process.argv.slice(2)
  require(filename && pin && output && extra.length === 0,
    'Usage: coalition-credit-rollup.mjs PINNED_ARCHIVE SHA256 NEW_REPORT')
  const result = measureCreditRollup(readFileSync(filename), pin)
  writeFileSync(output, JSON.stringify(result) + '\n', { flag: 'wx', mode: 0o600 })
  const { rows: _rows, ...summary } = result
  console.log(JSON.stringify(summary))
}
