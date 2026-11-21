import test from "node:test"
import assert from "node:assert/strict"
import { recoveryEvaluator } from "./routing-cost-joined-audit.mjs"
import { judgmentProtocol } from "./judgment-domain.mts"

test("recovery fixes the evaluator to the existing canonical judgment contract", () => {
  assert.equal(recoveryEvaluator({ evaluator: judgmentProtocol.evaluator }), "SCIFACT_LABEL_AND_RATIONALE/v2")
  assert.throws(() => recoveryEvaluator({ evaluator: "missing-or-wrong" }), /canonical judgment protocol/)
})
