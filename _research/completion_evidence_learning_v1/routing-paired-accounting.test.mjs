import assert from "node:assert/strict"
import { lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { test } from "node:test"
import { Effect } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { canonical, sha256 } from "./domain.mts"
import { accountPairedRoutingCosts } from "./routing-paired-accounting.mjs"
import { registerRoutingComparison, runRoutingComparison } from "./routing-shared-judgment-comparison.mjs"
import { planSharedRoutingComparison, verifyNativeDesign } from "./routing-shared-judgment-design.mjs"
import { loadRoutingTokenizer } from "./routing-cost-local-tokenizer.mjs"
import { loadAvailableSciFact } from "./scifact-availability.mjs"
import { runtime } from "./quality-native.mjs"
import { inventory } from "./run.mjs"
import { auditPreparedAccounting, comparePairedReplayTotals } from "./routing-paired-postrun-audit.mjs"
import { createDocumentWireLedger, inspectDocumentWire } from "./scifact-wire-ledger.mjs"

const makeSchedule = caseId => [
  { caseId, arm: "independent", phase: "ANALYZE", operator: "direct" },
  { caseId, arm: "independent", phase: "JUDGE", operator: "direct" },
  { caseId, arm: "independent", phase: "ANALYZE", operator: "reasoned" },
  { caseId, arm: "independent", phase: "JUDGE", operator: "reasoned" },
  { caseId, arm: "shared", phase: "ANALYZE", operator: "shared" },
  { caseId, arm: "shared", phase: "JUDGE", operator: "direct" },
  { caseId, arm: "shared", phase: "JUDGE", operator: "reasoned" }
]
const sample = () => {
  const cases = ["valid", "invalid", "skipped"].map(id => ({ id }))
  const schedule = cases.flatMap(row => makeSchedule(row.id))
  return { contract: "hswm-shared-routing-comparison/v1", cases, schedule,
    budget: { completionCalls: schedule.length, maximumOutputTokens: 8, maximumTokensPerCall: 32,
      fullContextTokenCeiling: schedule.length * 32 } }
}

const observed = stage => ({ arm: stage.arm, operator: stage.operator, grounded: true, certificateValid: true, status: "COMPLETE" })
const skipped = stage => ({ ...observed(stage), grounded: false, certificateValid: false, status: "DEPENDENCY_INVALID" })
const invalidCertificate = stage => ({ ...observed(stage), grounded: false, certificateValid: false })
function makeRows(plan, grade) {
  return plan.cases.map((row, index) => ({ caseId: row.id, verdicts: plan.schedule.slice(index * 7, index * 7 + 7)
    .filter(stage => stage.phase === "JUDGE").map(grade) }))
}

async function writeFixture(t, plan, rows, useTokens) {
  const root = await mkdtemp(join(tmpdir(), "hswm-paired-accounting-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const wire = join(root, "wire")
  const registration = registerRoutingComparison({ plan, planSha256: sha256(canonical(plan)) }, plan.budget.fullContextTokenCeiling)
  const writer = await createDocumentWireLedger(wire, registration)
  const replies = []
  const usage = { count: 3, max_model_len: plan.budget.maximumTokensPerCall }
  for (const [index, stage] of plan.schedule.entries()) {
    const verdict = rows[Math.floor(index / 7)].verdicts.find(item => item.arm === stage.arm && item.operator === stage.operator)
    if (stage.phase === "JUDGE" && verdict.status === "DEPENDENCY_INVALID") {
      await writer.skip(registration.schedule[index], replies[registration.skipDependencies[index] - 1])
      continue
    }
    const tokens = useTokens(stage)
    const wireResponse = Buffer.from(JSON.stringify({ usage: { prompt_tokens: 3, completion_tokens: tokens - 3, total_tokens: tokens } }))
    await writer.capture(registration.schedule[index], Buffer.from(JSON.stringify(stage)), usage, async () => {}, async () => wireResponse)
    replies[index] = sha256(wireResponse)
  }
  return inspectDocumentWire(wire, registration)
}

test("explains when total token reduction has the opposite sign in the fully valid cases", async t => {
  const plan = sample()
  const rows = makeRows(plan, stage => stage.caseId === "skipped" && stage.arm === "shared" ? skipped(stage)
    : stage.caseId === "invalid" && stage.arm === "shared" && stage.operator === "direct" ? invalidCertificate(stage) : observed(stage))
  const ledger = await writeFixture(t, plan, rows, stage => {
    if (stage.caseId === "valid") return stage.arm === "independent" ? 6 : stage.phase === "ANALYZE" ? 10 : 8
    if (stage.caseId === "invalid") return stage.arm === "independent" ? 7 : 5
    return stage.arm === "independent" ? 9 : 6
  })
  const audit = accountPairedRoutingCosts(plan, rows, ledger)
  const { allJudgmentsValid, recordedInvalid, dependencySkipped } = audit.cohorts
  assert.equal(audit.overall.tokenReduction, 41)
  assert.equal(allJudgmentsValid.tokenReduction, -2)
  assert.equal(recordedInvalid.tokenReduction, 13)
  assert.equal(recordedInvalid.shared.invalidRecordedJudgments, 1)
  assert.equal(recordedInvalid.shared.judgmentResponses, 2)
  assert.equal(dependencySkipped.tokenReduction, 30)
  assert.equal(dependencySkipped.shared.dependencySkippedJudgments, 2)
  assert.equal(dependencySkipped.shared.judgmentTokens, 0)
  assert.equal(dependencySkipped.shared.analysisTokens, 6)
  assert.equal(audit.overall.independent.jointlyGrounded, 3)
  assert.equal(audit.overall.shared.jointlyGrounded, 1)
  console.log(JSON.stringify({ evidence: "PAIRED_ROUTING_ACCOUNTING_SIGN_REVERSAL", overallTokenReduction: audit.overall.tokenReduction,
    allValidTokenReduction: allJudgmentsValid.tokenReduction, invalidResponseTokenReduction: recordedInvalid.tokenReduction,
    dependencySkippedTokenReduction: dependencySkipped.tokenReduction }))
})

test("refuses missing responses, altered token totals, duplicate stages and incorrect skip attribution", async t => {
  const plan = sample()
  const rows = makeRows(plan, stage => stage.caseId === "skipped" && stage.arm === "shared" ? skipped(stage) : observed(stage))
  const end = await writeFixture(t, plan, rows, () => 6)
  const wrong = (mutate, pattern) => {
    const changed = structuredClone(end)
    mutate(changed)
    assert.throws(() => accountPairedRoutingCosts(plan, rows, changed), pattern)
  }
  wrong(changed => { changed.complete = false }, /complete, metered/)
  wrong(changed => { changed.observedTokens++ }, /totals differ/)
  wrong(changed => { changed.attempts[0].number = changed.attempts[1].number }, /Duplicate/)
  wrong(changed => { changed.attempts[0].arm = "shared" }, /stage identity/)
  wrong(changed => { changed.skipped[0].skippedAfter-- }, /dependency skip/)
  const other = structuredClone(rows)
  other[2].verdicts.find(item => item.arm === "shared").status = "COMPLETE"
  assert.throws(() => accountPairedRoutingCosts(plan, other, end), /dependency skip/)
})

test("accounts every ordinal of the sealed 243-case comparison with synthetic responses", {
  skip: !process.env.HSWM_PAIRED_ACCOUNTING_DESIGN
}, async t => {
  const { study: { plan, planSha256 } } = JSON.parse(await readFile(process.env.HSWM_PAIRED_ACCOUNTING_DESIGN))
  assert.equal(sha256(canonical(plan)), planSha256)
  assert.equal(plan.cases.length, 243)
  const needsSkip = new Set(plan.cases.slice(0, 3).map(row => row.id))
  const invalid = new Set(plan.cases.slice(3, 5).map(row => row.id))
  const rows = makeRows(plan, stage => stage.arm === "shared" && needsSkip.has(stage.caseId) ? skipped(stage)
    : stage.arm === "shared" && stage.operator === "reasoned" && invalid.has(stage.caseId) ? invalidCertificate(stage) : observed(stage))
  const ledger = await writeFixture(t, plan, rows, () => 5)
  const audit = accountPairedRoutingCosts(plan, rows, ledger)
  assert.equal(ledger.observedResponses, 1695)
  assert.equal(ledger.skipped.length, 6)
  assert.equal(audit.overall.independent.totalTokens, 4860)
  assert.equal(audit.overall.shared.totalTokens, 3615)
  assert.equal(audit.cohorts.allJudgmentsValid.cases, 238)
  assert.equal(audit.cohorts.recordedInvalid.cases, 2)
  assert.equal(audit.cohorts.dependencySkipped.cases, 3)
  console.log(JSON.stringify({ evidence: "PAIRED_ROUTING_ACCOUNTING_SEALED_FIXTURE", planSha256, cases: audit.overall.cases,
    observedResponses: ledger.observedResponses, skipped: ledger.skipped.length, tokens: ledger.observedTokens,
    validCases: audit.cohorts.allJudgmentsValid.cases, recordedInvalidCases: audit.cohorts.recordedInvalid.cases,
    skippedCases: audit.cohorts.dependencySkipped.cases, modelCalls: 0 }))
})

test("native comparison reports valid, skipped and invalid-response costs without changing its finite gate", {
  skip: !process.env.HSWM_PAIRED_ACCOUNTING_DESIGN, timeout: 95000
}, async t => {
  const root = await mkdtemp(join(tmpdir(), "hswm-paired-accounting-native-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const prepared = JSON.parse(await readFile(join(dirname(process.env.HSWM_PAIRED_ACCOUNTING_DESIGN), "plan.json")))
  const available = await loadAvailableSciFact(prepared.dataset, prepared.archive)
  const selected = available.selected.slice(0, 8), candidateGroups = available.candidateGroups.slice(0, 8)
  const scoped = { ...available, selected, candidateGroups, report: { ...available.report, disjointCandidateGroups: 8,
    candidateGroupsSha256: sha256(canonical(candidateGroups)) } }
  const study = planSharedRoutingComparison(scoped)
  const tokenize = await loadRoutingTokenizer(prepared.tokenizerDirectory)
  const frozen = join(root, "frozen")
  const rehearsal = await Effect.runPromise(verifyNativeDesign(frozen, study, selected, tokenize))
  const sealed = Buffer.from(JSON.stringify({ study, rehearsal }))
  const native = await Effect.runPromise(runtime())
  const ledger = join(root, "live")
  const used = []
  const scopeCheck = async () => {}
  const report = await Effect.runPromise(runRoutingComparison(native, frozen, sealed, scoped, ledger, {
    kind: "FIXTURE", designSha256: sha256(sealed), maximumTotalTokens: study.plan.budget.fullContextTokenCeiling,
    tokenize, confirmScope: scopeCheck,
    send: async (request, stage, number, promptTokens) => {
      used.push(number)
      const wire = JSON.parse(request.body)
      const options = wire.response_format.json_schema.schema.properties.prediction.enum
      const badAnalysis = stage.caseId === selected[0].id && stage.arm === "shared" && stage.phase === "ANALYZE"
      const badCertificate = stage.caseId === selected[1].id && stage.arm === "shared" && stage.operator === "direct" && stage.phase === "JUDGE"
      const uncertainty = stage.phase === "ANALYZE" ? (badAnalysis ? "EVIDENCE: none" : "The supplied excerpt does not establish the full scope of the claim.")
        : badCertificate ? "EVIDENCE: 999999" : "EVIDENCE: 0"
      return Buffer.from(JSON.stringify({ model: study.plan.model,
        usage: { prompt_tokens: promptTokens, completion_tokens: 1, total_tokens: promptTokens + 1 },
        choices: [{ message: { content: JSON.stringify({ prediction: options[0], uncertainty }) } }] }))
    }
  }))
  assert.equal(report.status, "PAIRED_LEDGER_REHEARSED_OFFLINE")
  assert.equal(report.observedResponses, 54)
  assert.equal(report.newDispatches, 54)
  assert.equal(report.skippedDependencies.length, 2)
  assert.equal(used.length, 54)
  const accounting = report.pairedAccounting
  assert.equal(accounting.cohorts.allJudgmentsValid.cases, 6)
  assert.equal(accounting.cohorts.recordedInvalid.cases, 1)
  assert.equal(accounting.cohorts.dependencySkipped.cases, 1)
  assert.equal(accounting.cohorts.recordedInvalid.shared.invalidRecordedJudgments, 1)
  assert.equal(accounting.cohorts.dependencySkipped.shared.dependencySkippedJudgments, 2)
  assert.equal(accounting.overall.independent.totalTokens + accounting.overall.shared.totalTokens, report.observedTokens)
  assert.equal(report.passesFiniteCohortGate, report.comparisons.every(row =>
    row.difference >= -study.plan.evaluation.maximumGroundedCorrectnessLoss) &&
    report.relativeTokenReduction >= study.plan.evaluation.minimumProviderTokenReduction)
  assert.deepEqual(Object.values(accounting.cohorts).reduce((sum, group) => sum + group.tokenReduction, 0), accounting.overall.tokenReduction)
  console.log(JSON.stringify({ evidence: "PAIRED_ROUTING_ACCOUNTING_NATIVE_FIXTURE", cases: report.cases,
    observedResponses: report.observedResponses, skipped: report.skippedDependencies.length, validCases: accounting.cohorts.allJudgmentsValid.cases,
    recordedInvalidCases: accounting.cohorts.recordedInvalid.cases, skippedCases: accounting.cohorts.dependencySkipped.cases,
    originalFiniteGatePreserved: true, modelCalls: 0 }))
  if (process.env.HSWM_PAIRED_REFERENCE_RUNNER) {
    const { runRoutingComparison: original } = await import(pathToFileURL(process.env.HSWM_PAIRED_REFERENCE_RUNNER).href)
    const deny = async () => assert.fail("Settled comparison audits cannot dispatch or confirm scope")
    const options = { kind: "FIXTURE", designSha256: sha256(sealed), maximumTotalTokens: study.plan.budget.fullContextTokenCeiling,
      tokenize, replayOnly: true, confirmScope: deny, send: deny }
    const plan = { maximumCalls: study.plan.schedule.length }, planBytes = Buffer.from(JSON.stringify(plan))
    const access = Buffer.from('{"revoked":true}')
    for (const [filename, bytes] of [["plan.json", planBytes], ["design.json", sealed], ["access.json", access]]) {
      await writeFile(join(root, filename), bytes, { mode: 0o400 })
    }
    const unchanged = await inventory(root)
    let reference, supplemental
    const audit = await auditPreparedAccounting({
      root, plan, planBytes, sealed, access,
      baseline: { complete: true, unresolved: null, budgetProblem: null, planSha256: sha256(planBytes) },
      invoke: async command => {
        assert.equal(command, "check")
        reference = await Effect.runPromise(original(native, frozen, sealed, scoped, ledger, options))
        return reference
      }
    }, async directory => {
      supplemental = await Effect.runPromise(runRoutingComparison(native, frozen, sealed, scoped, directory, options))
      return supplemental
    })
    assert.equal(Object.hasOwn(reference, "pairedAccounting"), false)
    assert.equal(audit.status, "PAIRED_POSTRUN_ACCOUNTING_VERIFIED")
    assert.equal(audit.originalMeasuredTokens, reference.observedTokens)
    assert.equal(audit.accessUnchanged, true)
    assert.match(audit.ledgerSha256, /^[a-f0-9]{64}$/)
    assert.deepEqual(audit.pairedAccounting, accounting)
    assert.deepEqual(await inventory(root), unchanged)
    for (const change of [
      { observedTokens: reference.observedTokens + 1 },
      { ledgerPlanSha256: "0".repeat(64) },
      { comparisons: [] },
      { newDispatches: 1 }
    ]) assert.throws(() => comparePairedReplayTotals({ ...reference, ...change }, supplemental), /must consume|audits differ/)
    const missing = join(root, "missing-ledger")
    await assert.rejects(Effect.runPromise(runRoutingComparison(native, frozen, sealed, scoped, missing, options)), /existing journal directory/)
    await assert.rejects(lstat(missing), { code: "ENOENT" })
    assert.deepEqual(await inventory(root), unchanged)
    console.log(JSON.stringify({ evidence: "PAIRED_POSTRUN_ARCHIVED_PARITY", cases: reference.cases, settledResponses: reference.observedResponses,
      ledgerTokens: reference.observedTokens, originalHadNoSupplementalAccounting: true, archivesUnchanged: true,
      exactLedgerFingerprint: true, refusedMissingWithoutWrites: true, mismatchedTotalsRefused: true, modelCalls: 0 }))
  }
})
