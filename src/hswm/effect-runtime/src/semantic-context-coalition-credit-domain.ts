/** Exact signed credit from a complete three-rule intervention cube. */
import { createHash } from "node:crypto"
import { Either } from "effect"

// A bit denotes one ordered rule in the scoped intervention.
export const coalitionCreditSubsets = ["base", "a", "b", "ab", "c", "ac", "bc", "abc"] as const
export const coalitionCreditPairs = ["ab", "ac", "bc"] as const
type Subset = typeof coalitionCreditSubsets[number]
type Pair = typeof coalitionCreditPairs[number]
type Outcomes = Readonly<Record<Subset, number>>
interface CreditBasis {
  readonly receiptSha256: string
  readonly scopeSha256: string
  readonly eventSha256: string
}

interface CreditTerm {
  readonly id: string
  readonly subset: Subset
  readonly amount: number
}

const hash = (value: string) => /^[a-f0-9]{64}$/u.test(value)
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")
const sum = (terms: readonly CreditTerm[]) => terms.reduce((total, term) => total + term.amount, 0)
const magnitude = (terms: readonly CreditTerm[]) => terms.reduce((total, term) => total + Math.abs(term.amount), 0)
const mask = (subset: Subset) => coalitionCreditSubsets.indexOf(subset)
export function mergeCreditViews(views: readonly (readonly CreditTerm[])[]) {
  const terms = new Map<string, CreditTerm>()
  for (const view of views) {
    for (const term of view) {
      const prior = terms.get(term.id)
      if (prior && (prior.subset !== term.subset || prior.amount !== term.amount)) {
        return Either.left("Conflicting credit for the same scoped contribution")
      }
      terms.set(term.id, term)
    }
  }
  return Either.right([...terms.values()].sort((left, right) =>
    mask(left.subset) - mask(right.subset) || left.id.localeCompare(right.id)))
}

function compareViews(views: readonly (readonly CreditTerm[])[], merged: readonly CreditTerm[]) {
  const occurrences = views.flat()
  return {
    totalWithoutMerge: sum(occurrences),
    mergedTotal: sum(merged),
    duplicateReferences: occurrences.length - merged.length,
    repeatedAbsoluteCredit: magnitude(occurrences) - magnitude(merged),
  }
}

export const rollupCredit = (values: Outcomes, basis: CreditBasis) => Either.gen(function* () {
  if (Object.keys(values).length !== coalitionCreditSubsets.length ||
      !coalitionCreditSubsets.every(subset => values[subset] === 0 || values[subset] === 1)) {
    return yield* Either.left("Expected the complete binary outcome cube")
  }
  if (!hash(basis.receiptSha256) || !hash(basis.scopeSha256) || !hash(basis.eventSha256)) {
    return yield* Either.left("Expected exact credit provenance")
  }

  const terms: CreditTerm[] = []
  for (const [subsetMask, subset] of coalitionCreditSubsets.entries()) {
    const contained = terms.filter((_, priorMask) => (priorMask & subsetMask) === priorMask)
    terms.push({ id: digest([basis.receiptSha256, basis.scopeSha256, basis.eventSha256, subset]),
      subset, amount: values[subset] - sum(contained) })
  }

  const pairTerms = (source: readonly CreditTerm[], pair: Pair) => {
    const pairMask = mask(pair)
    return source.filter(term => {
      const termMask = mask(term.subset)
      return termMask > 0 && (termMask & pairMask) === termMask
    })
  }
  const lower = { ab: pairTerms(terms, "ab"), ac: pairTerms(terms, "ac"), bc: pairTerms(terms, "bc") }
  const whole = terms.filter(term => term.subset === "abc")
  const directViews = [...Object.values(lower), whole]
  const direct = yield* mergeCreditViews(directViews)
  const expectedEffect = values.abc - values.base
  if (direct.length !== terms.length - 1 || sum(direct) !== expectedEffect) {
    return yield* Either.left("Credit merge does not recover the full observed effect")
  }

  const nestedView = (shared: Pair) => Either.gen(function* () {
    const parents = yield* Either.all(coalitionCreditPairs.filter(pair => pair !== shared)
      .map(pair => mergeCreditViews([lower[shared], lower[pair]])))
    const views = [...parents, whole]
    const combined = yield* mergeCreditViews(views)
    if (direct.length !== combined.length || !direct.every((term, index) =>
      term.id === combined[index]?.id && term.amount === combined[index]?.amount)) {
      return yield* Either.left("Nested credit differs from direct credit")
    }
    return compareViews(views, combined)
  })
  const nested = yield* Either.all({ ab: nestedView("ab"), ac: nestedView("ac"), bc: nestedView("bc") })
  // Project each deployable pair from the merged root used for accounting.
  const pairScore = (pair: Pair) => values.base + sum(pairTerms(direct, pair))
  const pairScores = { ab: pairScore("ab"), ac: pairScore("ac"), bc: pairScore("bc") }
  if (!coalitionCreditPairs.every(pair => pairScores[pair] === values[pair])) {
    return yield* Either.left("Pair credit differs from the observed joint outcome")
  }
  return { baseline: values.base, expectedEffect, terms: direct, pairScores,
    direct: compareViews(directViews, direct), nested }
})
