import assert from "node:assert/strict"
import { test } from "node:test"
import { pairedQualityBound } from "./binomial-confidence.mts"

test("matches closed-form zero and all-discordant binomial cases", () => {
  const zero = pairedQualityBound(0, 0, 243, 0.0125)
  assert.equal(zero.estimate, 0)
  assert.ok(Math.abs(zero.lower - (0.00625 ** (1 / 243) - 1)) < 1e-15)
  const allGains = pairedQualityBound(3, 0, 3, 0.05)
  assert.ok(Math.abs(allGains.gainProbabilityLower - Math.cbrt(0.025)) < 1e-15)
  const allLosses = pairedQualityBound(0, 3, 3, 0.05)
  assert.equal(allLosses.lower, -1)
})

test("inverts opposite binomial tails for mixed discordance", () => {
  const { estimate, gainProbabilityLower: gain, lossProbabilityUpper: loss, lower } = pairedQualityBound(1, 1, 3, 0.1)
  assert.equal(estimate, 0)
  assert.ok(Math.abs(1 - (1 - gain) ** 3 - 0.05) < 1e-13)
  assert.ok(Math.abs((1 - loss) ** 3 + 3 * loss * (1 - loss) ** 2 - 0.05) < 1e-13)
  assert.equal(lower, gain - loss)
})

test("requires disjoint integer discordances and a positive error budget", () => {
  assert.throws(() => pairedQualityBound(4, 3, 6, 0.05), /Invalid paired/)
  assert.throws(() => pairedQualityBound(0.5, 1, 6, 0.05), /Invalid paired/)
  assert.throws(() => pairedQualityBound(0, 0, 0, 0.05), /Invalid paired/)
  assert.throws(() => pairedQualityBound(0, 0, 243, 0), /Invalid paired/)
})
