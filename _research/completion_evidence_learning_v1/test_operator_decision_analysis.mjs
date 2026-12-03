import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeOperatorDecisions, hypergeometricUpperTail } from './operator_decision_analysis.mjs'

import {citedRefutation} from './refutation_review_queue.mjs'

const validR = indices => ({category: 'REFUTED', certificateValid: true, indices})
const other = category => ({category, certificateValid: true, indices: [0]})
const decision = (independentDirect, independentReasoned, sharedDirect, sharedReasoned) => ({
  sourceSha256: 'a'.repeat(64),
  questionSha256: 'b'.repeat(64),
  independent: {direct: independentDirect, reasoned: independentReasoned},
  shared: {direct: sharedDirect, reasoned: sharedReasoned},
})

test('cited refutation rejects empty, duplicate and invalid certificates', () => {
  assert.equal(citedRefutation(validR([1])), true)
  assert.equal(citedRefutation(validR([])), false)
  assert.equal(citedRefutation(validR([1, 1])), false)
  assert.equal(citedRefutation({category: 'REFUTED', certificateValid: false, indices: [1]}), false)
  assert.equal(citedRefutation(other('SUPPORTED')), false)
})

test('hypergeometric upper tail has exact boundary behavior', () => {
  assert.equal(hypergeometricUpperTail(10, 4, 3, 0), 1)
  assert.equal(hypergeometricUpperTail(10, 4, 3, 4), 0)
  assert.ok(Math.abs(hypergeometricUpperTail(4, 2, 2, 2) - (1 / 6)) < 1e-12)
})

test('analysis separates direct/reasoned and independent/shared partitions without text', () => {
  const decisions = {
    c1: decision(validR([0]), validR([1]), validR([0]), other('INSUFFICIENT')),
    c2: decision(validR([0]), other('SUPPORTED'), other('SUPPORTED'), validR([0])),
    c3: decision(other('SUPPORTED'), validR([0]), validR([0]), validR([0])),
    c4: decision({category: 'REFUTED', certificateValid: false, indices: []}, validR([0]), other('INSUFFICIENT'), other('INSUFFICIENT')),
  }
  const result = analyzeOperatorDecisions(decisions, {c1: 'REFUTED', c2: 'SUPPORTED', c3: 'INSUFFICIENT', c4: 'REFUTED'})
  assert.equal(result.cases, 4)
  assert.equal(result.byArm.independent.direct.selected, 2)
  assert.equal(result.byArm.independent.reasoned.selected, 3)
  assert.equal(result.byArm.independent.intersection.selected, 1)
  assert.equal(result.byArm.independent.disagreement.directOnly.goldDistribution.SUPPORTED, 1)
  assert.equal(result.byArm.shared.intersection.selected, 1)
  assert.equal(result.crossArmByOperator.direct.bothArms.selected, 1)
  assert.equal(result.crossArmByOperator.reasoned.sharedOnly.selected, 1)
  const conditional = result.byArm.independent.conditionalReasonedRetention
  assert.equal(conditional.conditionalDenominator, 3)
  assert.equal(conditional.held, 2)
  assert.equal(conditional.kept, 1)
  assert.deepEqual(conditional.expectedKeptGoldDistribution, {SUPPORTED: 0, REFUTED: 2 / 3, INSUFFICIENT: 1 / 3})
  assert.deepEqual(conditional.observedKeptGoldDistribution, {SUPPORTED: 0, REFUTED: 1, INSUFFICIENT: 0})
  assert.ok(Math.abs(conditional.expectedKeptTrue - (2 / 3)) < 1e-12)
  assert.ok(Math.abs(conditional.expectedKeptFalse - (1 / 3)) < 1e-12)
  assert.equal(conditional.observedKeptTrue, 1)
  assert.equal(conditional.observedKeptFalse, 0)
  assert.ok(Math.abs(conditional.exactUpperTailKeptRefuted - (2 / 3)) < 1e-12)
  const agreement = result.byArm.independent.agreementAudit
  assert.equal(agreement.reasonedCitedRefuted, 3)
  assert.equal(agreement.rawLabelAgreement.selected, 2)
  assert.equal(agreement.validCitedAgreement.selected, 1)
  assert.equal(agreement.removed.directOther.selected, 1)
  assert.equal(agreement.removed.missingCertificate.selected, 0)
  assert.equal(agreement.removed.invalidCertificate.selected, 1)
  assert.equal(agreement.directLabelConfusionWithinReasonedCitedRefuted.REFUTED.goldDistribution.REFUTED, 2)
})

test('analysis fails closed on missing gold or operator signal', () => {
  const decisions = {c1: decision(validR([0]), validR([0]), validR([0]), validR([0]))}
  assert.throws(() => analyzeOperatorDecisions(decisions, {}), /case set mismatch/)
  assert.throws(() => analyzeOperatorDecisions({c1: {...decisions.c1, shared: {direct: validR([0])}}}, {c1: 'REFUTED'}), /missing shared\/reasoned/)
})
