import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canonical, sha256 } from './domain.mts'
import { boundRoutingPrefix, boundRoutingSuffix } from './routing-cost-prefix-bounds.mjs'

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

const pendingCases = [{ id: 'p', panel: 'primary' }, { id: 't', panel: 'trigger' }]
const pendingArms = ['always_reasoned', 'fixed_router']
const noObserved = { always_reasoned: [], fixed_router: [] }
const calibration = (rows, tokens, contextLimit = 4) => ({
  status: 'SUFFIX_FIRST_REQUESTS_PREVIEWED', rows, rowsSha256: sha256(canonical(rows)), newCalls: 0, materializedRows: 0,
  tokenizer: { measuredContextLimit: contextLimit, calibratedWires: 0 },
  remainingMaximumCalls: 2 * rows.length, remainingMaximumTokens: tokens
})
const pendingRows = pendingArms.flatMap(arm => pendingCases.map(({ id, panel }) =>
  ({ arm, caseId: id, panel, calibratedPromptTokens: 1 })))

test('exhaustive panel envelopes respect both arm budgets and the shared budget', () => {
  const budgets = { always_reasoned: 5, fixed_router: 7, combined: 11 }
  const result = boundRoutingSuffix(pendingCases, noObserved, budgets, calibration(pendingRows, budgets.combined), 1)
  assert.equal(result.budget.coverage, 'PARTIAL_ENVELOPE_FITS')
  const primary = [], trigger = []
  for (let pBaseline = 2; pBaseline <= 6; pBaseline++) {
    for (let tBaseline = 2; tBaseline <= 6; tBaseline++) {
      for (let pRouter = 2; pRouter <= 6; pRouter++) {
        for (let tRouter = 2; tRouter <= 6; tRouter++) {
          const baseline = pBaseline + tBaseline, router = pRouter + tRouter
          if (baseline > budgets.always_reasoned || router > budgets.fixed_router || baseline + router > budgets.combined) continue
          primary.push(pRouter - pBaseline)
          trigger.push(tRouter - tBaseline)
          assert.ok(pRouter >= pBaseline || tRouter >= tBaseline)
        }
      }
    }
  }
  assert.ok(primary.length > 0)
  assert.deepEqual(result.panels.primary.difference, { minimum: Math.min(...primary), maximum: Math.max(...primary) })
  assert.deepEqual(result.panels.trigger.difference, { minimum: Math.min(...trigger), maximum: Math.max(...trigger) })
  assert.equal(result.panels.primary.qualityPreservingSavings, 'NOT_IDENTIFIED')
  assert.equal(result.panels.trigger.qualityPreservingSavings, 'NOT_IDENTIFIED')
  assert.equal(result.bothPanels, 'RULED_OUT_BY_BOUNDS')
})

test('historical context ceiling guarantees the full envelope only within the registered caps', () => {
  const rows = pendingRows.map(row => ({ ...row, calibratedPromptTokens: row.arm === 'always_reasoned' ? 2 : 1 }))
  const budgets = { always_reasoned: 16, fixed_router: 14, combined: 30 }
  const result = boundRoutingSuffix(pendingCases, noObserved, budgets, calibration(rows, budgets.combined, 5), 1)
  assert.equal(result.budget.coverage, 'ENTIRE_ENVELOPE_FITS')
  assert.deepEqual(result.budget.total, {
    treatments: 4, firstPromptTokens: 6, minimum: 10, maximum: 30, remaining: 30, headroomAtMaximum: 0
  })
  assert.equal(result.fullEnvelopeContextLimitWithinBudget, 5)
  assert.equal(result.bothPanels, 'NOT_IDENTIFIED')
  const tight = boundRoutingSuffix(pendingCases, noObserved, { ...budgets, combined: 9 }, calibration(rows, 9, 5), 1)
  assert.equal(tight.budget.coverage, 'MINIMUM_EXCEEDS_REMAINING_BUDGET')
  assert.equal(tight.panels, null)
  assert.equal(tight.bothPanels, 'NO_COMPLETE_SUFFIX_WITHIN_BUDGET')
})

test('rejects wrong or incomplete calibrated treatments and changed first-prompt measurements', () => {
  const budgets = { always_reasoned: 16, fixed_router: 14, combined: 30 }
  const bound = preview => boundRoutingSuffix(pendingCases, noObserved, budgets, preview, 1)
  const valid = calibration(pendingRows, 30)
  assert.throws(() => bound({ ...valid, rowsSha256: 'c'.repeat(64) }), /calibration does not match/)
  assert.throws(() => bound({ ...valid, remainingMaximumTokens: 31 }), /calibration does not match/)
  assert.throws(() => bound(calibration([...pendingRows.slice(0, 3), pendingRows[0]], 30)), /duplicated/)
  assert.throws(() => bound(calibration([{ ...pendingRows[0], panel: 'trigger' }, ...pendingRows.slice(1)], 30)), /Unexpected/)
  assert.throws(() => bound(calibration([{ ...pendingRows[0], calibratedPromptTokens: 4 }, ...pendingRows.slice(1)], 30)), /out-of-context/)
  assert.throws(() => bound({ ...calibration(pendingRows.slice(1), 30), remainingMaximumCalls: 8 }), /omits a locked/)
})
