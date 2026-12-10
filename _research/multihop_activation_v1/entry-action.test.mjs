import assert from "node:assert/strict"
import test from "node:test"
import { cases } from "./evidence-corpus.mjs"
import { readJson, judgeEntryAudit } from "./entry-action-check.mjs"
import { join } from "node:path"

const program = readJson(join(import.meta.dirname, "entry-action-protocol.jsonld"))
// Hand-scored cases exercise the decision boundary only.
const matrix = () => program.schedule["@list"].map(({caseId,mode}) => ({
  caseId,entryMode:mode,qualified:caseId === "test-missing" || (caseId === "test-luma-signal" && mode === program.treatment),
  reason:caseId === "test-missing" ? "APPROPRIATE_ABSTENTION" : "SCORED_ANSWER"
}))

test("requires a qualified recovery and preserves appropriate abstention", () => {
  const rows = matrix()
  assert.deepEqual(judgeEntryAudit("live", rows, program, cases), {
    decision:"PROCEED", contrasts:{answerableQualifiedGains:1,qualifiedLosses:0}
  })
  const missing = rows.find(r => r.caseId === "test-missing" && r.entryMode === program.treatment)
  missing.qualified = false; missing.reason = "WRONG_ANSWER"
  assert.equal(judgeEntryAudit("live", rows, program, cases).decision, "HOLD")
  assert.equal(judgeEntryAudit("live", rows, program, cases).contrasts.qualifiedLosses, 1)
})
test("retains a regression even if the two totals tie; rejects a duplicate or partial cohort", () => {
  const rows = matrix()
  rows.find(r => r.caseId === "test-neri-cargo" && r.entryMode === program.control).qualified = true
  assert.deepEqual(judgeEntryAudit("live", rows, program, cases), {
    decision:"HOLD", contrasts:{answerableQualifiedGains:1,qualifiedLosses:1}
  })
  assert.throws(() => judgeEntryAudit("live", rows.slice(1), program, cases))
  assert.throws(() => judgeEntryAudit("live", [...rows.slice(1),rows[1]], program, cases))
})
test("keeps scripted and archived observations outside the fresh paired gate", () => {
  for (const kind of ["scripted","replay"])
    assert.deepEqual(judgeEntryAudit(kind, matrix(), program, cases), {decision:"OFFLINE_NO_FRESH_PAIRED_RESULT",contrasts:null})
})
