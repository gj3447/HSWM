import test from "node:test"
import assert from "node:assert/strict"
import { auditWireUsage, enforceCostBudget, recoveryEvaluator } from "./routing-cost-joined-audit.mjs"
import { judgmentProtocol } from "./judgment-domain.mts"

test("recovery fixes the evaluator to the existing canonical judgment contract", () => {
  assert.equal(recoveryEvaluator({ evaluator: judgmentProtocol.evaluator }), "SCIFACT_LABEL_AND_RATIONALE/v2")
  assert.throws(() => recoveryEvaluator({ evaluator: "missing-or-wrong" }), /canonical judgment protocol/)
})

test("counts each observed wire once and attributes preserved responses to the recovered row", () => {
  const raw = [
    { number: 1, response: { label: "already-evaluated", response: { usage: { total_tokens: 12 } } } },
    { number: 2, response: { label: "recovered-direct", response: { usage: { total_tokens: 8 } } } },
    { number: 3, response: { label: "recovered-direct", response: { usage: { total_tokens: 9 } } } },
  ]
  const completed = { label: "already-evaluated", wireIds: [1] }
  const recovered = { label: "recovered-direct", wireIds: [2, 3] }

  assert.deepEqual(auditWireUsage(raw, [completed, recovered]), { calls: 3, tokens: 29 })
  assert.throws(() => auditWireUsage(raw, [completed]), /wire 2 has no matching row/i)
  assert.throws(() => auditWireUsage(raw, [completed, { ...recovered, wireIds: [1, 2, 3] }]), /duplicate row attribution/i)
  assert.throws(() => auditWireUsage(raw, [completed, { ...recovered, label: "other-case" }]), /no matching row/i)
  assert.throws(() => auditWireUsage(raw.slice(0, 2), [completed, recovered]), /missing wire/i)
})

test("the final audit accepts the exact caps and refuses overruns or absent limits", () => {
  const limits = { maximumCalls: 120, maximumTokens: 480000 }

  assert.doesNotThrow(() => enforceCostBudget({ calls: 120, tokens: 480000 }, limits, "combined study"))
  assert.throws(() => enforceCostBudget({ calls: 121, tokens: 479999 }, limits, "combined study"), /121\/120 calls/)
  assert.throws(() => enforceCostBudget({ calls: 120, tokens: 480001 }, limits, "combined study"), /480001\/480000 tokens/)
  assert.throws(() => enforceCostBudget({ calls: 120, tokens: 480000 }, {}, "combined study"), /invalid cost budget/)
})
