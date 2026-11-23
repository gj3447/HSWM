import assert from "node:assert/strict"
import { test } from "node:test"
import { observedRoutingTransferSensitivity } from "./routing-cost-observable-subrules.mjs"

const cases = [
  { id: "safe", group: "source-a", panel: "primary", question: "Alpha beta gamma delta?" },
  { id: "loss", group: "source-b", panel: "trigger", question: "Epsilon theta kappa lambda?" },
  { id: "reference", group: "source-c", panel: "trigger", question: "Question with 2 markers?" },
]
const observed = (operator, totalTokens, grounded, labelCorrect = grounded) =>
  ({ operator, totalTokens, grounded, labelCorrect, wireCalls: 2 })
const rows = [
  { caseId: "safe", baseline: observed("reasoned", 30, true), routed: observed("direct", 15, true) },
  { caseId: "loss", baseline: observed("reasoned", 30, true), routed: observed("direct", 10, false, true) },
  { caseId: "reference", baseline: observed("reasoned", 32, true), routed: observed("reasoned", 10, true) },
]

test("rejects retrospective optimism when a supported class fails on the omitted source", () => {
  const result = observedRoutingTransferSensitivity(cases, rows)
  assert.equal(result.sourceGroups, 3)
  assert.deepEqual(result.retrospectiveFit.directWordCounts, [])
  assert.deepEqual(result.byHeldSourceGroup[0].directCases, ["loss"])
  assert.equal(result.byHeldSourceGroup[0].result.panels.trigger.tokensSaved, 20)
  assert.equal(result.byHeldSourceGroup[0].result.panels.trigger.groundedDelta, -1)
  assert.equal(result.byHeldSourceGroup[0].result.panels.trigger.labelDelta, 0)
  assert.ok(result.byHeldSourceGroup.slice(1).every(item => item.directCases.length === 0))
  assert.equal(result.byHeldPanel.result.panels.trigger.tokensSaved, 20)
})

test("changing only the omitted case response cannot affect its fitted decision", () => {
  const result = observedRoutingTransferSensitivity(cases, rows)
  const altered = structuredClone(rows)
  altered[1].routed = observed("direct", 50, true)
  const rerun = observedRoutingTransferSensitivity(cases, altered)
  const locate = value => value.byHeldSourceGroup[0].folds.find(fold => fold.heldDirectCases.includes("loss"))
  assert.deepEqual(locate(rerun), locate(result))
  assert.notEqual(result.byHeldSourceGroup[0].result.panels.trigger.groundedDelta,
    rerun.byHeldSourceGroup[0].result.panels.trigger.groundedDelta)
})

test("shared documents stay out of training for source and panel holds", () => {
  const shared = cases.map(item => item.id === "reference" ? item : { ...item, documentId: 5 })
  const result = observedRoutingTransferSensitivity(shared, rows)
  assert.equal(result.sourceGroups, 2)
  assert.deepEqual(result.byHeldSourceGroup[0].directCases, [])
  assert.deepEqual(result.byHeldPanel.directCases, [])
  assert.equal(result.byHeldPanel.folds.find(fold => fold.id === "primary").trainingCases, 1)
})
