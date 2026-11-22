import assert from "node:assert/strict"
import test from "node:test"
import { createHash } from "node:crypto"
import { judgmentProtocol } from "./judgment-domain.mts"
import { patchNewPlan, shortEvaluator } from "./live-routing-cost-v2.mjs"

const digest = value => createHash("sha256").update(JSON.stringify(value, null, 2) + "\n").digest("hex")

test("binds the direct evaluator before a fresh cohort can run", () => {
  const root = {
    contract: "hswm-live-routing-cost/v1",
    children: { always_reasoned: { root: "/a" }, fixed_router: { root: "/b" } },
  }
  const children = {
    always_reasoned: { contract: root.contract, arm: "always_reasoned", shortEvaluator },
    fixed_router: { contract: root.contract, arm: "fixed_router", shortEvaluator },
  }
  const patched = patchNewPlan(root, { revoked: false }, children)
  for (const arm of ["always_reasoned", "fixed_router"]) {
    assert.equal(patched.children[arm].evaluator, judgmentProtocol.evaluator)
    assert.equal(patched.children[arm].shortEvaluator, shortEvaluator)
    assert.equal(patched.plan.children[arm].planSha256, digest(patched.children[arm]))
  }
  assert.equal(patched.access.planSha256, digest(patched.plan))
})

test("refuses to retrofit a plan after provider artifacts exist", () => {
  const root = { contract: "hswm-live-routing-cost/v1", children: { always_reasoned: {}, fixed_router: {} } }
  assert.throws(() => patchNewPlan(root, { revoked: false }, {
    always_reasoned: { contract: root.contract, arm: "always_reasoned", shortEvaluator, rows: ["called"] },
    fixed_router: { contract: root.contract, arm: "fixed_router", shortEvaluator },
  }), /untouched/)
})
