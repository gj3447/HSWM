/** Route two source-bound decisions without consulting reference labels. */
export function citedRefutation(signal) {
  const indices = signal?.indices
  return signal?.category === 'REFUTED' && signal.certificateValid === true &&
    Array.isArray(indices) && indices.length > 0 && indices.length <= 5 &&
    indices.every(i => Number.isSafeInteger(i) && i >= 0) && new Set(indices).size === indices.length
}

export function routeRefutation(direct, reasoned) {
  const directR = citedRefutation(direct)
  const reasonedR = citedRefutation(reasoned)
  if (directR && reasonedR) {
    return {status: 'PRIORITY_BOTH_R', cited: [...new Set([...direct.indices, ...reasoned.indices])].sort((a,b) => a-b)}
  }
  if (reasonedR) return {status: 'HOLD_DISAGREE_REASONED_ONLY', cited: [...reasoned.indices].sort((a,b) => a-b)}
  if (directR) return {status: 'HOLD_DISAGREE_DIRECT_ONLY', cited: [...direct.indices].sort((a,b) => a-b)}
  return {status: 'NOT_ROUTED', cited: []}
}
