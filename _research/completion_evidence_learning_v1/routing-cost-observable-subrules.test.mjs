import assert from "node:assert/strict"
import { test } from "node:test"
import { beforeDispatchFeatures, observedRoutingSubruleEnvelope } from "./routing-cost-observable-subrules.mjs"
import { route } from "./live-routing-cost.mjs"

const cases = [
  { id: "p3", panel: "primary", question: "Alpha beta gamma?" },
  { id: "t3", panel: "trigger", question: "Study claims result?" },
  { id: "t4", panel: "trigger", question: "Study claims limited result?" },
  { id: "pd", panel: "primary", question: "Study covers 2 years?" }
]
const observed = (panel, operator, totalTokens, correct = true) => ({
  panel, operator, totalTokens, grounded: correct, labelCorrect: correct, wireCalls: 2
})
const rows = [
  { caseId: "p3", baseline: observed("primary", "reasoned", 20), routed: observed("primary", "direct", 14) },
  { caseId: "t3", baseline: observed("trigger", "reasoned", 10), routed: observed("trigger", "direct", 3, false) },
  { caseId: "t4", baseline: observed("trigger", "reasoned", 10), routed: observed("trigger", "direct", 5) },
  { caseId: "pd", baseline: observed("primary", "reasoned", 12), routed: observed("primary", "reasoned", 9) }
]

test("uses exactly the lexical information available to the original router", () => {
  for (const question of [
    ...cases.map(item => item.question),
    "Can it work without data?", "The rate decreased.", "It wasn't ready?", "a b c d e f g h i"
  ]) {
    const { elapsedMs: _elapsed, selectedOperator, ...original } = route(question)
    const calculated = beforeDispatchFeatures(question)
    assert.deepEqual(calculated, original)
    assert.equal(calculated.eligible ? "direct" : "reasoned", selectedOperator)
  }
})

test("same observable class cannot choose differently across panels after looking at outcomes", () => {
  const result = observedRoutingSubruleEnvelope(cases, rows)
  assert.deepEqual(result.eligibleWordCounts, [3, 4])
  assert.equal(result.testedClassPolicies, 4)
  assert.equal(result.qualityPreservingClassPolicies, 2)
  assert.deepEqual(result.bestForPrimary.directWordCounts, [4])
  assert.deepEqual(result.bestForTrigger.directWordCounts, [4])
  assert.equal(result.bestForPrimary.panels.primary.tokensSaved, 0)
  assert.equal(result.bestForTrigger.panels.trigger.tokensSaved, 5)
  assert.equal(result.classEffects.find(rule => rule.directWordCounts[0] === 3).preservesBothQualityCounts, false)
  assert.ok(result.thresholds.filter(rule => rule.preservesBothQualityCounts).every(rule =>
    rule.panels.primary.direct + rule.panels.trigger.direct === 0))
  // The actual router's ineligible reasoned sample happened to be cheaper;
  // the replays cannot treat that alternate sample as part of a direct switch.
  assert.equal(result.actualRouter.panels.primary.tokensSaved, 9)
  assert.equal(result.thresholds.at(-1).panels.primary.tokensSaved, 6)
})

test("rejects lost, duplicate or misbound historical pairs", () => {
  assert.throws(() => observedRoutingSubruleEnvelope(cases, rows.slice(1)), /exactly once/)
  assert.throws(() => observedRoutingSubruleEnvelope(cases, [rows[0], rows[0], ...rows.slice(2)]), /exactly once/)
  const wrongOperator = structuredClone(rows)
  wrongOperator[3].routed.operator = "direct"
  assert.throws(() => observedRoutingSubruleEnvelope(cases, wrongOperator), /original pre-dispatch rule/)
  const noCall = structuredClone(rows)
  noCall[2].routed.wireCalls = 1
  assert.throws(() => observedRoutingSubruleEnvelope(cases, noCall), /complete measured/)
  const wrongPanel = structuredClone(rows)
  wrongPanel[0].baseline.panel = "trigger"
  assert.throws(() => observedRoutingSubruleEnvelope(cases, wrongPanel), /original panel/)
})

test("gets panel membership from the manifest when archived row projections omit it", () => {
  const archived = structuredClone(rows)
  for (const pair of archived) {
    delete pair.baseline.panel
    delete pair.routed.panel
  }
  assert.deepEqual(observedRoutingSubruleEnvelope(cases, archived), observedRoutingSubruleEnvelope(cases, rows))
})
