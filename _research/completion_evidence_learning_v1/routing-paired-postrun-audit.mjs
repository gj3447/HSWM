#!/usr/bin/env node
/** Verify supplemental costs against the original pinned, read-only comparison. */
import { lstat, readdir } from "node:fs/promises"
import { Socket } from "node:net"
import { fileURLToPath } from "node:url"
import { join } from "node:path"
import { canonical, sha256 } from "./domain.mts"
import { inspectPinnedPrepared, sealedFile } from "./routing-frozen-batch-audit.mjs"

const require = (ok, detail) => { if (!ok) throw new Error(detail) }
const deny = () => { throw new Error("Network disabled for comparison postrun audit") }
const referenceFields = [
  "status", "measurementSource", "planSha256", "ledgerPlanSha256", "knownAnalysisInputTokens",
  "cases", "scheduledStages", "observedResponses", "skippedDependencies", "replayed", "newDispatches",
  "observedTokens", "usage", "relativeTokenReduction", "comparisons", "passesFiniteCohortGate"
]

export function comparePairedReplayTotals(reference, supplemental) {
  require(referenceFields.every(field => Object.hasOwn(reference, field) && Object.hasOwn(supplemental, field)),
    "Comparison audit report lacks its original measures")
  require(reference.newDispatches === 0 && supplemental.newDispatches === 0 &&
    reference.replayed === reference.observedResponses && supplemental.replayed === supplemental.observedResponses,
    "Both comparison audits must consume only their settled responses")
  for (const field of referenceFields) {
    require(canonical(reference[field]) === canonical(supplemental[field]), `Original and supplemental audits differ at ${field}`)
  }
  require(supplemental.pairedAccounting?.overall.cases === reference.cases &&
    supplemental.pairedAccounting.overall.independent.totalTokens === reference.usage.independent &&
    supplemental.pairedAccounting.overall.shared.totalTokens === reference.usage.shared,
    "Supplemental accounting is not bound to the original totals")
  return supplemental.pairedAccounting
}

async function fingerprintLedger(directory, maximumCalls) {
  const entries = []
  require((await lstat(directory)).isDirectory(), "Expected an existing plain comparison ledger")
  for (const kind of ["wire", "analysis"]) {
    const folder = join(directory, kind)
    require((await lstat(folder)).isDirectory(), "Expected an existing plain comparison ledger directory")
    const files = await readdir(folder, { withFileTypes: true })
    require(files.length <= (kind === "wire" ? 2 : 1) * maximumCalls &&
      files.every(file => file.isFile() && /^(?:[0-9]+-(?:intent|response)|[0-9]+)\.json$/.test(file.name)),
    "Unsettled or foreign artifact in the comparison ledger")
    for (const file of files.toSorted((a, b) => a.name.localeCompare(b.name))) {
      entries.push({ kind, name: file.name, sha256: sha256(await sealedFile(join(folder, file.name))) })
    }
  }
  return sha256(canonical(entries))
}

export async function auditPreparedAccounting(prepared, replay) {
  const { root, plan, planBytes, sealed, access, baseline, invoke } = prepared
  const trustedSha256 = baseline.planSha256
  if (!baseline.complete || baseline.unresolved !== null || baseline.budgetProblem !== null) {
    return { status: "SETTLED_PAIRED_LEDGER_REQUIRED", planSha256: trustedSha256,
      ledgerStatus: baseline.status, observedResponses: baseline.responses, modelCalls: 0 }
  }
  const directory = join(root, "live")
  const ledgerSha256 = await fingerprintLedger(directory, plan.maximumCalls)
  const reference = await invoke("check", 240000)
  const supplemental = await replay(directory)
  const pairedAccounting = comparePairedReplayTotals(reference, supplemental)
  require(ledgerSha256 === await fingerprintLedger(directory, plan.maximumCalls) &&
    (await sealedFile(join(root, "plan.json"))).equals(planBytes) &&
    (await sealedFile(join(root, "design.json"))).equals(sealed), "Registered comparison artifacts changed during audit")
  const accessUnchanged = (await sealedFile(join(root, "access.json"), 16384)).equals(access)
  return { status: "PAIRED_POSTRUN_ACCOUNTING_VERIFIED", planSha256: trustedSha256, ledgerSha256,
    originalMeasuredTokens: reference.observedTokens, originalFiniteGate: reference.passesFiniteCohortGate,
    observedResponses: reference.observedResponses, pairedAccounting, accessUnchanged, modelCalls: 0 }
}

async function replayPrepared(prepared, directory) {
  const { root, plan, sealed, baseline } = prepared
  globalThis.fetch = deny
  Socket.prototype.connect = deny
  process.chdir(fileURLToPath(new URL("../..", import.meta.url)))
  const [{ Effect }, { runtime }, { runRoutingComparison }, { loadAvailableSciFact }, { loadRoutingTokenizer }] = await Promise.all([
    import("../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"),
    import("./quality-native.mjs"), import("./routing-shared-judgment-comparison.mjs"),
    import("./scifact-availability.mjs"), import("./routing-cost-local-tokenizer.mjs")
  ])
  const [native, available, tokenize] = await Promise.all([
    Effect.runPromise(runtime()), loadAvailableSciFact(plan.dataset, plan.archive), loadRoutingTokenizer(plan.tokenizerDirectory)
  ])
  return Effect.runPromise(runRoutingComparison(native, join(root, "frozen"), sealed, available, directory, {
    kind: "MANAGED_PROVIDER", scopeRunSha256: baseline.planSha256, designSha256: plan.designSha256, maximumTotalTokens: plan.maximumTotalTokens,
    tokenize, replayOnly: true, confirmScope: deny, send: deny
  }))
}

if (import.meta.main) {
  try {
    const [root, trustedSha256, ...extra] = process.argv.slice(2)
    require(root && trustedSha256 && extra.length === 0, "Usage: routing-paired-postrun-audit.mjs ROOT EXPECTED_PLAN_SHA256")
    const prepared = await inspectPinnedPrepared(root, trustedSha256)
    const result = await auditPreparedAccounting(prepared, directory => replayPrepared(prepared, directory))
    process.stdout.write(JSON.stringify(result) + "\n")
  } catch (error) {
    process.stderr.write((error?.detail ?? error?.message ?? String(error)) + "\n")
    process.exitCode = 1
  }
}
