import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boundRoutingPrefix } from './routing-cost-prefix-bounds.mjs'

const cases = ['p1', 'p2', 'p3', 't1', 't2'].map(id => ({ id, panel: id.startsWith('p') ? 'primary' : 'trigger' }))
const row = (caseId, tokens, grounded, labelCorrect = grounded, source = 'NATIVE_ROW') =>
  ({ caseId, tokens, grounded, labelCorrect, source })

test('bounds reflect missing accuracy, wire-only scores and the shared remaining cap', () => {
  const result = boundRoutingPrefix(cases, {
    always_reasoned: [row('p1', 3, true), row('p2', 4, false, true)],
    fixed_router: [row('p1', 2, true), row('p3', 5, false, false, 'ARCHIVED_WIRE_SCORE_ONLY')]
  }, { always_reasoned: 12, fixed_router: 11, combined: 16 })
  assert.deepEqual(result.budget, { observedTokens: 14, remainingCombinedTokens: 2,
    remainingArmTokens: { always_reasoned: 5, fixed_router: 4 } })
  const { primary, trigger } = result.panels
  assert.equal(primary.observedPairs, 1)
  assert.equal(primary.wireOnlyAssessments, 1)
  assert.deepEqual(primary.unobserved, { always_reasoned: 1, fixed_router: 1 })
  assert.deepEqual(primary.grounded.difference, { minimum: -1, maximum: 1 })
  assert.deepEqual(primary.labels.difference, { minimum: -2, maximum: 0 })
  assert.equal(primary.labels.routerMinusBaselineCorrectNeededFromMissing, 1)
  assert.deepEqual(primary.tokens.difference, { minimum: -2, maximum: 2 })
  assert.equal(primary.tokens.baselineMinusRouterTokensNeededFromMissing, 1)
  assert.equal(primary.qualityPreservingSavings, 'NOT_IDENTIFIED')
  assert.deepEqual(trigger.grounded.difference, { minimum: -2, maximum: 2 })
  assert.deepEqual(trigger.tokens.difference, { minimum: -2, maximum: 2 })
})

test('a completed panel is exact even when the other panel has unused budgets', () => {
  const result = boundRoutingPrefix(cases, {
    always_reasoned: [row('p1', 2, true), row('p2', 2, true), row('p3', 2, true)],
    fixed_router: [row('p1', 1, true), row('p2', 1, true), row('p3', 1, true)]
  }, { always_reasoned: 30, fixed_router: 30, combined: 60 })
  assert.deepEqual(result.panels.primary.tokens.difference, { minimum: -3, maximum: -3 })
  assert.equal(result.panels.primary.qualityPreservingSavings, 'FORCED_WITHIN_BOUNDS')
  assert.equal(result.panels.trigger.qualityPreservingSavings, 'NOT_IDENTIFIED')
})

test('an already missed accuracy gate is ruled out and invalid prefix inputs fail closed', () => {
  const budgets = { always_reasoned: 9, fixed_router: 9, combined: 18 }
  const baseline = [row('p1', 2, true), row('p2', 2, true), row('p3', 2, true)]
  const result = boundRoutingPrefix(cases, {
    always_reasoned: baseline, fixed_router: [row('p1', 1, false, true)]
  }, budgets)
  assert.equal(result.panels.primary.qualityPreservingSavings, 'RULED_OUT_BY_BOUNDS')
  assert.throws(() => boundRoutingPrefix(cases, { always_reasoned: baseline, fixed_router: [row('absent', 1, true)] }, budgets),
    /Unexpected or duplicate/)
  assert.throws(() => boundRoutingPrefix(cases, { always_reasoned: [], fixed_router: [row('p1', 1, true, false)] }, budgets),
    /Malformed observed cost or assessment/)
  assert.throws(() => boundRoutingPrefix(cases, { always_reasoned: baseline, fixed_router: [row('p1', 3, true)] }, { ...budgets, combined: 8 }),
    /exceeds the shared token budget/)
})
