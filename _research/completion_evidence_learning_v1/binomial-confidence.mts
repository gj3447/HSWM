/** Invert one-sided binomial tails as in Clopper–Pearson (1934), DOI 10.1093/biomet/26.4.404. */

function lowerProbability(count: number, size: number, alpha: number): number {
  if (count === 0) return 0
  if (count === size) return Math.exp(Math.log(alpha) / size)

  let logChoose = 0
  const terms = Math.min(count, size - count)
  for (let j = 1; j <= terms; j++) logChoose += Math.log((size - terms + j) / j)
  const recurrence = Array.from({ length: size - count }, (_, offset) => {
    const k = count + offset
    return Math.log((size - k) / (k + 1))
  })
  const logAlpha = Math.log(alpha)
  let low = 0, high = 1
  for (let iteration = 0; iteration < 64; iteration++) {
    const p = (low + high) / 2
    if (p === low || p === high) break
    const logP = Math.log(p), logQ = Math.log1p(-p)
    let term = logChoose + count * logP + (size - count) * logQ
    let tail = term
    for (const ratio of recurrence) {
      term += ratio + logP - logQ
      const larger = Math.max(term, tail)
      tail = larger + Math.log1p(Math.exp(Math.min(term, tail) - larger))
    }
    if (tail < logAlpha) low = p
    else high = p
  }
  return low
}

/**
 * For one binary outcome pair per i.i.d. source group, the quality difference
 * is P(candidate only correct) minus P(baseline only correct). Allocate half
 * the contrast error to each one-sided marginal bound. The union bound does
 * not require the two discordance counts to be independent of one another.
 */
export function pairedQualityBound(gainCount: number, lossCount: number, groups: number, alpha: number) {
  if (![gainCount, lossCount, groups].every(Number.isSafeInteger) || groups < 1 || gainCount < 0 || lossCount < 0 ||
      gainCount > groups - lossCount || !(alpha / 2 > 0 && alpha < 1)) {
    throw new Error("Invalid paired binary counts or error probability")
  }
  const tail = alpha / 2
  const gainProbabilityLower = lowerProbability(gainCount, groups, tail)
  const lossProbabilityUpper = lossCount === 0
    ? -Math.expm1(Math.log(tail) / groups)
    : 1 - lowerProbability(groups - lossCount, groups, tail)
  return { estimate: (gainCount - lossCount) / groups, lower: gainProbabilityLower - lossProbabilityUpper,
    gainCount, lossCount, gainProbabilityLower, lossProbabilityUpper }
}
