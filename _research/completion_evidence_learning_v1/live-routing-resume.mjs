#!/usr/bin/env node
/** Run only the source-pinned unobserved suffix after joined offline recovery. */
import { readFile, writeFile, mkdir, readdir, realpath } from "node:fs/promises"
import { resolve, join, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { io, need, json, save, boundedJson } from "./run.mjs"
import { pinsFor } from "./judgment-run.mjs"
import { client, auditRows } from "./quality-run.mjs"
import { runtime, inStore, executeQuality, stateHash } from "./quality-native.mjs"
import { actualTokens } from "./guards.mts"
import { sha256, canonical } from "./domain.mts"
import { route, protocol as originalProtocol } from "./live-routing-cost.mjs"
import {
  dispatchIntentContract, durableCompletionHttp, measuredProviderElapsed, providerTimingContract, providerUsageContract, publishResumeRecord,
  resumeEventName, syncCompletedRow, verifyDurableResponseUsage, verifyResumePrefix
} from "./routing-cost-resume-prefix.mjs"
import { readArchivedAnalysis, replayFirstResponse, replayRecordedTreatment, verifyRecordedTargetRequest, withAnalysisReplay, withMemoryEvidence } from "./routing-cost-archive-replay.mjs"

const self = fileURLToPath(import.meta.url)
const arms = ["always_reasoned", "fixed_router"]
const originalPlanSha256 = "8eebe42870c919705aa10558355c00d79eb2425fdf7a2c5ce7cba652787f5369"
const caps = { calls: 120, tokens: 480000 }
const prefix = { calls: 78, tokens: 232016 }
const expectedBudgetByArm = { always_reasoned: { maximumCalls: 22, maximumTokens: 125819 }, fixed_router: { maximumCalls: 20, maximumTokens: 122165 } }

export const protocol = {
  contract: "hswm-live-routing-resume/v1", sourceContract: "hswm-routing-cost-joined-audit/v1",
  originalPlanSha256, prefix, caps, maximumNewCalls: 42, maximumNewTokens: 247984,
  providerTiming: providerTimingContract,
  dispatchIntent: dispatchIntentContract,
  providerUsage: providerUsageContract,
  maximumWallMs: 7200000,
  inference: "FRESH_SCOPE_SUFFIX_ONLY; SOURCE_PREFIX_READ_ONLY; NOT_A_RETRY_OR_W_LEARNING",
}

const read = path => io(() => readFile(path))
const readJson = path => json(path)
const readJsonAsync = async path => JSON.parse(await readFile(path, "utf8"))
const labelFor = (c, op) => `${c.id}-${op}`
const bytesUsage = reply => actualTokens(reply)

const sourceWire = async child => {
  const names = await readdir(join(child, "wire"))
  const ids = names.filter(name => /^\d+-response\.json$/.test(name)).map(name => Number(name.split("-")[0])).sort((a, b) => a - b)
  if (!ids.every((id, i) => id === i + 1) || names.filter(name => /^\d+-request\.json$/.test(name)).length !== ids.length) throw new Error(`source wire sequence invalid: ${child}`)
  let tokens = 0
  for (const id of ids) {
    const request = JSON.parse(await readFile(join(child, "wire", `${id}-request.json`), "utf8"))
    const response = JSON.parse(await readFile(join(child, "wire", `${id}-response.json`), "utf8"))
    const requestBody = JSON.parse(await readFile(join(child, "wire", `${id}-request.body`), "utf8"))
    const responseBody = JSON.parse(await readFile(join(child, "wire", `${id}-response.body`), "utf8"))
    if (canonical(request) !== canonical(requestBody) || canonical(response.response) !== canonical(responseBody)) throw new Error(`source raw wire differs: ${child} ${id}`)
    tokens += bytesUsage(response.response)
  }
  return { calls: ids.length, tokens }
}

const recoveredRow = async (root, recovery, originalPlan) => {
  const value = await readJsonAsync(join(root, "recovered-row.json"))
  if (value.contract !== "hswm-live-routing-recovered-row/v1" || value.original_plan_sha256 !== originalPlanSha256 || value.arm !== "fixed_router" || recovery.recovered?.arm !== "fixed_router" || recovery.original_plan_sha256 !== originalPlanSha256) throw new Error("recovery plan differs")
  const row = value.row
  if (!row || row.caseId !== "scifact-268-970012" || row.label !== "scifact-268-970012-direct" || row.operator !== "direct" || canonical(row.wireIds) !== canonical([39, 40]) || !row.assessment) throw new Error("recovered row does not name the unique delivered direct case")
  const child = join(recovery.original_root, "fixed_router")
  let tokens = 0
  for (const id of row.wireIds) tokens += bytesUsage((await readJsonAsync(join(child, "wire", `${id}-response.json`))).response)
  if (tokens !== row.tokens) throw new Error("recovered row token total differs from archived wires")
  const c = originalPlan.cases.find(item => item.id === row.caseId)
  if (!c || route(c.question).selectedOperator !== "direct") throw new Error("recovered case does not match fixed router")
  return { row, sha256: sha256(await readFile(join(root, "recovered-row.json"))) }
}

const boundScope = root => Effect.gen(function* () {
  const bytes = yield* read(join(root, "resume-plan.json"))
  const plan = yield* io(async () => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)))
  const access = yield* readJson(join(root, "resume-access.json"))
  yield* need(plan.root === root && plan.contract === protocol.contract && plan.originalPlanSha256 === originalPlanSha256 &&
    access.expiresAt === plan.expiresAt && access.planSha256 === sha256(bytes) &&
    (plan.providerTiming === undefined || plan.providerTiming === providerTimingContract) &&
    (plan.dispatchIntent === undefined || plan.dispatchIntent === dispatchIntentContract && plan.providerTiming === providerTimingContract) &&
    (plan.providerUsage === undefined || plan.providerUsage === providerUsageContract && plan.dispatchIntent === dispatchIntentContract) &&
    arms.every(arm => plan.children[arm]?.workRoot === join(root, "continuation", arm)),
  "NOT_READY: resume plan does not match its bound access")
  return { plan, access }
})

const freshScope = root => Effect.gen(function* () {
  const { plan, access } = yield* boundScope(root)
  yield* need(access.revoked === false && Date.now() < Date.parse(plan.expiresAt), "NOT_READY: fresh scope expired or revoked")
  for (const pin of plan.pins) yield* need(sha256(yield* read(pin.path)) === pin.sha256, `NOT_READY: pinned bytes changed ${pin.path}`)
  return plan
})

const childScope = workRoot => Effect.gen(function* () {
  const root = dirname(dirname(workRoot)), parent = yield* freshScope(root), plan = yield* readJson(join(workRoot, "plan.json"))
  const child = parent.children[plan.arm]
  yield* need(plan.workRoot === workRoot && plan.resumeRoot === root && child?.workRoot === workRoot && child.resumePlanSha256 === sha256(yield* read(join(workRoot, "plan.json"))) && canonical(parent.budgetByArm[plan.arm]) === canonical({ maximumCalls: plan.maximumCalls, maximumTokens: plan.maximumTokens }) && child.sourceChildPlanSha256 === sha256(yield* read(join(plan.storeRoot, "plan.json"))) && plan.providerTiming === parent.providerTiming &&
    plan.dispatchIntent === parent.dispatchIntent && plan.providerUsage === parent.providerUsage, "NOT_READY: child scope differs")
  return plan
})

const runOne = (workRoot, storeRoot, child, r, c, op, label, firstWireNumber, recovered) => Effect.gen(function* () {
  const model = (yield* readJson(join(workRoot, "model.json"))).id
  const frozen = yield* readJson(join(storeRoot, "frozen.json")), ids = []
  const providerTiming = child.providerTiming === providerTimingContract
  const reconcileUsage = child.providerUsage === providerUsageContract
  const scope = () => childScope(workRoot)
  const wire = join(workRoot, "wire"), prepared = recovered?.prepared, replayed = recovered?.wire
  const transport = providerTiming ? { ...r, NativeAdaptiveHttpClient:
    durableCompletionHttp(wire, firstWireNumber, r.NativeAdaptiveHttpClient, scope,
      child.dispatchIntent === dispatchIntentContract, reconcileUsage, prepared) } : r
  const verifyReceipt = reconcileUsage ? (number, request, response) => verifyDurableResponseUsage(wire, number, request, response) : undefined
  const http = client(workRoot, child, transport, model, label, ids, scope, verifyReceipt,
    replayed === undefined ? undefined : firstWireNumber, prepared)
  const dispatch = replayed === undefined ? http :
    replayFirstResponse(replayed, child, model, { postJson: request => prepared === undefined
      ? recovered.confirm().pipe(Effect.zipRight(http.postJson(request))) : http.postJson(request)
    }, number => ids.push(number))
  const session = yield* inStore(r, storeRoot, rt => Effect.gen(function* () {
    yield* need(stateHash(r, yield* rt.snapshot) === frozen.stateSha256, "cloned frozen state changed")
    const execution = replayed !== undefined && prepared !== undefined
      ? withAnalysisReplay(r, rt, yield* readArchivedAnalysis(rt, join(storeRoot, 'stores', 'frozen'), prepared.request, op)) : r
    const result = yield* executeQuality(execution, rt, c, op, child, model, dispatch)
    yield* need(ids.length === result.stages.length && ids.length >= 1, "missing observed provider step")
    yield* need(prepared === undefined || ids.includes(prepared.number), "Replayed treatment did not consume the stored request")
    if (replayed !== undefined && ids.length === 1) yield* recovered.confirm()
    let tokens = 0, elapsedMs = 0
    for (const id of ids) {
      const response = yield* readJson(join(wire, `${id}-response.json`))
      tokens += bytesUsage(response.response)
      elapsedMs += providerTiming ? yield* io(() => measuredProviderElapsed(wire, id)) : response.elapsedMs
    }
    yield* save(join(workRoot, "rows", `${label}.json`), { label, caseId: c.id, split: c.split, panel: c.panel, operator: op, wireIds: ids, tokens, elapsedMs,
      ...(providerTiming ? { providerTiming: providerTimingContract } : {}),
      ...(replayed === undefined ? {} : { replayedFirstWire: replayed.number }),
      ...(prepared === undefined ? {} : { reusedPreparedWire: prepared.number }), ...result })
    yield* io(() => syncCompletedRow(workRoot, label, ids, providerTiming))
    yield* need(stateHash(r, yield* rt.snapshot) === frozen.stateSha256, "AUDIT changed cloned frozen state")
    return undefined
  }))
  return { ids, reads: session.reads }
})

const prepare = (root, sourceInput) => Effect.gen(function* () {
  yield* need(!!process.env.STORAGE_ARTIFACT_DIR && (yield* io(() => realpath(dirname(root)))) === (yield* io(() => realpath(process.env.STORAGE_ARTIFACT_DIR))), "resume root must be a managed artifact child")
  const sourceRoot = yield* io(() => realpath(sourceInput)), recovery = yield* readJson(join(sourceRoot, "recovery-plan.json"))
  yield* need(recovery.contract === protocol.sourceContract && recovery.root === sourceRoot && recovery.original_plan_sha256 === originalPlanSha256, "joined source recovery plan differs")
  const originalPlan = yield* readJson(join(recovery.original_root, "plan.json")), originalAccess = recovery.original_access
  yield* need(originalPlan.contract === originalProtocol.contract && sha256(yield* read(join(recovery.original_root, "plan.json"))) === originalPlanSha256 && originalAccess?.revoked === false, "original source plan/access differs")
  const recovered = yield* io(() => recoveredRow(sourceRoot, recovery, originalPlan)), spent = { calls: 0, tokens: 0 }, sourceUsage = {}, budgetByArm = {}
  for (const arm of arms) {
    const child = recovery.children?.[arm]?.root
    yield* need(typeof child === "string" && Array.isArray(recovery.children?.[arm]?.remaining_case_ids) && typeof recovery.children[arm].source_frozen_state_sha256 === "string", `missing joined source child ${arm}`)
    const usage = yield* io(() => sourceWire(join(recovery.original_root, arm)))
    const originalChild = yield* readJson(join(recovery.original_root, arm, "plan.json"))
    const remainingBudget = { maximumCalls: originalChild.maximumCalls - usage.calls, maximumTokens: originalChild.maximumTokens - usage.tokens }
    yield* need(canonical(remainingBudget) === canonical(expectedBudgetByArm[arm]), `registered remaining ${arm} budget differs`)
    sourceUsage[arm] = usage
    budgetByArm[arm] = remainingBudget
    spent.calls += usage.calls; spent.tokens += usage.tokens
  }
  yield* need(canonical(spent) === canonical(prefix), "registered original prefix differs")
  const remaining = Object.fromEntries(arms.map(arm => [arm, recovery.children[arm].remaining_case_ids.map(id => originalPlan.cases.find(item => item.id === id))]))
  yield* need(remaining.always_reasoned.length === 11 && remaining.fixed_router.length === 10 && Object.values(remaining).flat().every(Boolean), "unexpected source suffix")
  yield* io(() => mkdir(root, { mode: 0o700 }))
  for (const name of ["continuation", "resume-events", "implementation"]) yield* io(() => mkdir(join(root, name), { mode: 0o700 }))
  const pins = yield* io(() => pinsFor([self, ...["quality-run.mjs", "quality-native.mjs", "live-routing-cost.mjs",
    "routing-cost-resume-prefix.mjs", "routing-cost-archive-replay.mjs"]
    .map(name => fileURLToPath(new URL(name, import.meta.url)))]))
  for (const pin of pins) yield* io(async () => writeFile(join(root, "implementation", pin.sha256), await readFile(pin.path), { flag: "wx", mode: 0o600 }))
  const expiresAt = new Date(Date.now() + protocol.maximumWallMs).toISOString(), children = {}
  for (const arm of arms) {
    const storeRoot = recovery.children[arm].root, workRoot = join(root, "continuation", arm), max = budgetByArm[arm], sourcePlan = yield* readJson(join(storeRoot, "plan.json"))
    yield* io(() => mkdir(workRoot, { mode: 0o700 }))
    for (const name of ["rows", "wire", "events"]) yield* io(() => mkdir(join(workRoot, name), { mode: 0o700 }))
    const frozen = yield* readJson(join(storeRoot, "frozen.json"))
    yield* need(sha256(canonical(sourcePlan.programs)) === originalPlan.programsSha256, `frozen program binding differs for ${arm}`)
    const child = { contract: protocol.contract, arm, resumeRoot: root, workRoot, storeRoot, sourceOriginalRoot: recovery.original_root, originalPlanSha256, sourceFrozenStateSha256: recovery.children[arm].source_frozen_state_sha256, sourceCloneInventorySha256: recovery.children[arm].clone_inventory_sha256 ?? null, transport: originalPlan.transport, presentation: originalPlan.presentation, maxTokens: originalPlan.maxTokens, sampling: originalPlan.sampling, programs: sourcePlan.programs, evaluator: "SCIFACT_LABEL_AND_RATIONALE/v2", shortEvaluator: sourcePlan.shortEvaluator, cases: remaining[arm], maximumCalls: max.maximumCalls, maximumTokens: max.maximumTokens, providerTiming: protocol.providerTiming, dispatchIntent: protocol.dispatchIntent, providerUsage: protocol.providerUsage, pins, expiresAt }
    yield* save(join(workRoot, "plan.json"), child)
    yield* save(join(workRoot, "frozen.json"), frozen)
    children[arm] = { workRoot, storeRoot, remainingCaseIds: remaining[arm].map(item => item.id), sourceChildPlanSha256: sha256(yield* read(join(storeRoot, "plan.json"))), resumePlanSha256: sha256(yield* read(join(workRoot, "plan.json"))) }
  }
  const plan = { ...protocol, root, sourceRoot, originalSourceRoot: recovery.original_root, originalAccess: { revoked: originalAccess.revoked, expiresAt: originalAccess.expires_at, historicalReadOnly: true }, originalPrefix: spent, sourceUsage, recovered, originalCases: originalPlan.cases, children, budgetByArm, pins, createdAt: new Date().toISOString(), expiresAt }
  yield* save(join(root, "resume-plan.json"), plan)
  yield* save(join(root, "resume-access.json"), { revoked: false, expiresAt, planSha256: sha256(yield* read(join(root, "resume-plan.json"))), approvalBasis: "CURRENT_USER_REQUEST_MEASURE_UNMEASURED_ITEMS_2026-11-21", recipient: "designated gj3447 HSWM maintainer", visibility: "LOCAL_ONLY", purpose: "fresh reachability and bounded execution only for the source-pinned unobserved suffix", mappings: [{ resource: "urn:hswm:live-routing-resume", workspace: "selected-hswm-project", representation: root, capability: "NATIVE_SUFFIX_AND_RAW_RECEIPTS" }, { resource: "urn:hswm:live-routing-cost-original", workspace: "selected-hswm-project", representation: recovery.original_root, capability: "PINNED_READ_ONLY_ARCHIVE" }, { resource: "urn:hswm:existing-model", workspace: "existing-loopback", representation: originalPlan.transport, capability: "ONE_MODELS_GET_AND_AT_MOST_42_NEW_BOUNDED_COMPLETIONS" }], excluded: ["original expired/revoked execution scope", "resending source prefix", "holdout cases", "gold labels and rationales", "credentials"], revocation: "Set revoked:true; each new request rechecks fresh scope. No automatic retry or renewal." })
  yield* save(join(root, "continuation-manifest.json"), { contract: protocol.contract, root, source_root: sourceRoot, original_plan_sha256: originalPlanSha256, children: Object.fromEntries(arms.map(arm => [arm, { work_root: children[arm].workRoot, clone_root: children[arm].storeRoot, work_plan_sha256: children[arm].resumePlanSha256, clone_plan_sha256: children[arm].sourceChildPlanSha256, remaining_case_ids: children[arm].remainingCaseIds }])), budget_by_arm: budgetByArm, recovered_row_sha256: recovered.sha256 })
  return { status: "PREPARED", originalCalls: spent.calls, originalTokens: spent.tokens, remainingCalls: 42, remainingByArm: Object.fromEntries(arms.map(arm => [arm, children[arm].remainingCaseIds.length])), budgetByArm }
})

const initialize = root => Effect.gen(function* () {
  const plan = yield* freshScope(root), r = yield* runtime(), models = yield* io(async () => { const response = await fetch(originalProtocol.transport + "/models", { signal: AbortSignal.timeout(10000) }); if (!response.ok) throw new Error(`NOT_READY_MODELS_${response.status}`); return boundedJson(response) })
  const expected = yield* readJson(join(plan.originalSourceRoot, "always_reasoned", "model.json"))
  yield* need(models.data?.length === 1 && models.data[0].id === expected.id, "NOT_READY: fresh model registration differs")
  for (const arm of arms) {
    const child = plan.children[arm], sourceFrozen = yield* readJson(join(child.storeRoot, "frozen.json")), state = yield* inStore(r, child.storeRoot, rt => Effect.gen(function* () { return stateHash(r, yield* rt.snapshot) }), true)
    yield* need(state.result === sourceFrozen.stateSha256, `cloned frozen state differs ${arm}`)
    yield* save(join(child.workRoot, "model.json"), { id: models.data[0].id, registration: models, checkpoint: "PROVIDER_DECLARATION_NOT_WEIGHT_ATTESTATION", reachability: "FRESH_SCOPE_MODELS_GET" })
  }
  return { status: "INITIALIZED", model: models.data[0].id }
})

export function buildResumeQueue(originalCases, remainingCaseIds) {
  const queue = []
  const remaining = Object.fromEntries(arms.map(arm => [arm, new Set(remainingCaseIds[arm])]))
  if (remainingCaseIds.always_reasoned.length !== 11 || remainingCaseIds.fixed_router.length !== 10 ||
    remaining.always_reasoned.size !== 11 || remaining.fixed_router.size !== 10) {
    throw new Error("suffix must contain the exact eleven baseline and ten router treatments")
  }
  const indexByPanel = { primary: 0, trigger: 0 }
  let fullIndex = 0
  for (const c of originalCases) {
    if (!Object.hasOwn(indexByPanel, c.panel)) throw new Error("suffix contains an unknown panel")
    const order = indexByPanel[c.panel]++ % 2 === 0 ? arms : [...arms].reverse()
    for (const arm of order) {
      if (remaining[arm].delete(c.id)) queue.push({ arm, c, originalIndex: fullIndex })
      fullIndex++
    }
  }
  if (queue.length !== 21 || !queue.every((item, i) => item.originalIndex === 39 + i)) {
    throw new Error("suffix would not continue original AB/BA schedule")
  }
  return queue
}

const operatorFor = ({ arm, c }) => arm === "always_reasoned" ? "reasoned" : route(c.question).selectedOperator
const queueFor = plan => buildResumeQueue(plan.originalCases,
  Object.fromEntries(arms.map(arm => [arm, plan.children[arm].remainingCaseIds])))
const readPrefix = (root, plan, queue, options) =>
  io(() => verifyResumePrefix(root, queue, plan.children, operatorFor, { ...options,
    providerTiming: plan.providerTiming === providerTimingContract, dispatchIntent: plan.dispatchIntent === dispatchIntentContract,
    reconcileUsage: plan.providerUsage === providerUsageContract }))

const checkPrefixBudgets = (plan, prefix) => Effect.gen(function* () {
  const combined = { ...plan.originalPrefix }
  for (const arm of arms) {
    const { wires, tokens } = prefix.byArm[arm]
    const { maximumCalls, maximumTokens } = plan.budgetByArm[arm]
    yield* need(wires.length <= maximumCalls && tokens <= maximumTokens, `Committed ${arm} prefix exceeds its budget`)
    combined.calls += wires.length
    combined.tokens += tokens
  }
  yield* need(combined.calls <= caps.calls && combined.tokens <= caps.tokens, "Committed prefix exceeds the combined budget")
  return combined
})

const inspectPrefix = root => Effect.gen(function* () {
  const { plan } = yield* boundScope(root)
  const queue = yield* io(async () => queueFor(plan))
  const prefix = yield* readPrefix(root, plan, queue)
  yield* checkPrefixBudgets(plan, prefix)
  return { status: "VERIFIED_SUFFIX_BOUNDARY", completed: prefix.events.length, remaining: queue.length - prefix.events.length,
    nextOriginalIndex: queue[prefix.events.length]?.originalIndex ?? null, newCalls: 0 }
})

const auditCompletedRows = (plan, r, prefix) => Effect.gen(function* () {
  const report = {}
  for (const arm of arms) {
    const child = plan.children[arm], rows = prefix.byArm[arm].rows
    if (rows.length === 0) continue
    const p = yield* childScope(child.workRoot)
    const model = (yield* readJson(join(child.workRoot, "model.json"))).id
    const frozen = yield* readJson(join(child.storeRoot, "frozen.json"))
    const seen = new Set()
    const audited = yield* inStore(r, child.storeRoot, rt => auditRows(child.workRoot, p, r, rt, rows, model, frozen, seen), true)
    const savedWires = rows.reduce((sum, row) => sum + row.wireIds.length, 0)
    yield* need(seen.size === savedWires, `Native audit lacks a committed wire for ${arm}`)
    report[arm] = audited.reads
  }
  return report
})

const inspectRecordedRow = root => Effect.gen(function* () {
  const { plan } = yield* boundScope(root)
  const queue = yield* io(async () => queueFor(plan))
  const prefix = yield* readPrefix(root, plan, queue, { allowRecordedNext: true })
  yield* checkPrefixBudgets(plan, prefix)
  return { status: prefix.candidate === null ? "NO_UNCOMMITTED_ROW" : "ROW_AWAITS_NATIVE_AUDIT",
    candidate: prefix.candidate, completed: prefix.events.length, newCalls: 0 }
})

const requireManagedRecovery = root => Effect.gen(function* () {
  yield* need(!!process.env.STORAGE_ARTIFACT_DIR &&
    (yield* io(() => realpath(dirname(root)))) === (yield* io(() => realpath(process.env.STORAGE_ARTIFACT_DIR))),
  "Recorded row recovery requires its authorized managed artifact root")
})

const sameObservedWires = (before, after) => canonical(before.events) === canonical(after.events) &&
  arms.every(arm => canonical(before.byArm[arm].wireDigests) === canonical(after.byArm[arm].wireDigests))

const recoverRecordedRow = root => Effect.gen(function* () {
  yield* requireManagedRecovery(root)
  const plan = yield* freshScope(root), r = yield* runtime()
  const queue = yield* io(async () => queueFor(plan))
  const prefix = yield* readPrefix(root, plan, queue, { allowRecordedNext: true })
  yield* need(prefix.candidate !== null, "No complete uncommitted next row")
  yield* checkPrefixBudgets(plan, prefix)
  const reads = yield* auditCompletedRows(plan, r, prefix)
  const again = yield* readPrefix(root, plan, queue, { allowRecordedNext: true })
  yield* need(sameObservedWires(prefix, again) && canonical(again.candidate) === canonical(prefix.candidate),
  "Recorded row evidence changed during native audit")
  const candidate = prefix.candidate
  const event = { ...candidate, route: { selectedOperator: candidate.operator, elapsedMs: null },
    startUtcMs: null, monotonicElapsedMs: null, recoveredFrom: "VERIFIED_EXISTING_NATIVE_ROW", reads: reads[candidate.arm] }
  const path = join(root, "resume-events", resumeEventName(event.sequence, event.arm, event.caseId))
  const row = prefix.byArm[event.arm].rows.at(-1)
  yield* io(() => syncCompletedRow(plan.children[event.arm].workRoot, row.label, row.wireIds,
    plan.providerTiming === providerTimingContract))
  const active = yield* freshScope(root)
  yield* need(canonical(active) === canonical(plan), "Resume plan changed before event publication")
  yield* io(() => publishResumeRecord(path, event))
  const stored = yield* readPrefix(root, plan, queue)
  yield* need(canonical(stored.events.at(-1)) === canonical(event), "Recovered event did not become the exact next checkpoint")
  return { status: "RECOVERED_EXISTING_ROW_EVENT", originalIndex: event.originalIndex,
    nextOriginalIndex: queue[stored.events.length]?.originalIndex ?? null, timingMeasured: false, newCalls: 0 }
})

const wireMetadata = candidate => {
  if (candidate === null) return null
  const { wires: _ignored, ...fields } = candidate
  return fields
}

const inspectRecordedWire = root => Effect.gen(function* () {
  const { plan } = yield* boundScope(root)
  const queue = yield* io(async () => queueFor(plan))
  const prefix = yield* readPrefix(root, plan, queue, { allowWireNext: true })
  yield* checkPrefixBudgets(plan, prefix)
  return { status: prefix.wireCandidate === null ? "NO_UNCOMMITTED_WIRE_PAIR" : "WIRE_PAIR_AWAITS_NATIVE_REPLAY",
    candidate: wireMetadata(prefix.wireCandidate), completed: prefix.events.length, newCalls: 0 }
})

const inspectDispatch = root => Effect.gen(function* () {
  const { plan } = yield* boundScope(root)
  yield* need(plan.dispatchIntent === dispatchIntentContract, "Dispatch intent is unavailable for this historical plan")
  const queue = yield* io(async () => queueFor(plan))
  const prefix = yield* readPrefix(root, plan, queue, { inspectDispatch: true, allowWireNext: true })
  yield* checkPrefixBudgets(plan, prefix)
  return { status: prefix.unfinishedDispatch?.evidence ?? (prefix.wireCandidate ? "WIRE_PAIR_AWAITS_NATIVE_REPLAY" : "VERIFIED_SUFFIX_BOUNDARY"),
    completed: prefix.events.length, unfinished: prefix.unfinishedDispatch, newCalls: 0 }
})

const recoverRecordedResponse = root => Effect.gen(function* () {
  yield* requireManagedRecovery(root)
  const plan = yield* freshScope(root), r = yield* runtime()
  const queue = yield* io(async () => queueFor(plan))
  const options = { allowRawResponse: true, allowFirstResponse: true, allowWireNext: true }
  const prefix = yield* readPrefix(root, plan, queue, options)
  const candidate = prefix.rawResponseCandidate
  yield* need(candidate !== null, "No verified response body awaiting its envelope")
  yield* checkPrefixBudgets(plan, prefix)
  yield* auditCompletedRows(plan, r, prefix)
  const item = queue[candidate.sequence], child = plan.children[item.arm], p = yield* childScope(child.workRoot)
  const captured = candidate.wires.at(-1), operator = operatorFor(item)
  const model = (yield* readJson(join(child.workRoot, "model.json"))).id
  const frozen = yield* readJson(join(child.storeRoot, "frozen.json"))
  const rehearsal = yield* inStore(r, child.storeRoot, rt => Effect.gen(function* () {
    yield* need(stateHash(r, yield* rt.snapshot) === frozen.stateSha256, "Response recovery requires its exact frozen state")
    yield* withMemoryEvidence(rt, memory => verifyRecordedTargetRequest(r, memory, child.storeRoot, item.c, operator, p, model, candidate.wires))
  }), true)
  yield* need(rehearsal.reads.nativeSubmissions === 0, "Response recovery submitted native writes")
  const wireDir = join(child.workRoot, "wire")
  yield* io(() => verifyDurableResponseUsage(wireDir, captured.number, captured.requestBody, captured.responseBody))
  const again = yield* readPrefix(root, plan, queue, options)
  yield* need(sameObservedWires(prefix, again) && canonical(wireMetadata(again.rawResponseCandidate)) === canonical(wireMetadata(candidate)),
    "Captured response changed during recovery")
  const active = yield* freshScope(root)
  yield* need(canonical(active) === canonical(plan), "Resume plan changed before response publication")
  yield* io(() => publishResumeRecord(join(wireDir, `${captured.number}-response.json`), captured.response))
  const readback = yield* readPrefix(root, plan, queue, { allowFirstResponse: true, allowWireNext: true })
  const stored = readback.wireCandidate?.wires.at(-1) ?? readback.firstResponseCandidate?.wire
  yield* need(stored?.number === captured.number && stored.requestBody.equals(captured.requestBody) &&
    stored.responseBody.equals(captured.responseBody) && canonical(stored.response) === canonical(captured.response),
  "Recovered response envelope differs from the verified observation")
  return { status: "RECOVERED_RESPONSE_ENVELOPE", originalIndex: candidate.originalIndex, arm: item.arm,
    wireNumber: captured.number, observedTokens: captured.tokens,
    boundary: readback.wireCandidate === null ? "FIRST_RESPONSE_ONLY" : "WIRE_PAIR_AWAITS_NATIVE_REPLAY", newCalls: 0 }
})

const recoverRecordedWire = root => Effect.gen(function* () {
  yield* requireManagedRecovery(root)
  const plan = yield* freshScope(root), r = yield* runtime()
  const queue = yield* io(async () => queueFor(plan))
  const prefix = yield* readPrefix(root, plan, queue, { allowWireNext: true })
  const candidate = prefix.wireCandidate
  yield* need(candidate !== null, "No complete uncommitted next wire pair")
  yield* checkPrefixBudgets(plan, prefix)
  yield* auditCompletedRows(plan, r, prefix)
  const { arm, operator, label, wireIds, tokens, elapsedMs, wires } = candidate
  const c = queue[candidate.sequence].c, child = plan.children[arm]
  const p = yield* childScope(child.workRoot)
  const frozen = yield* readJson(join(child.storeRoot, "frozen.json"))
  const model = (yield* readJson(join(child.workRoot, "model.json"))).id
  const session = yield* inStore(r, child.storeRoot, rt => Effect.gen(function* () {
    yield* need(stateHash(r, yield* rt.snapshot) === frozen.stateSha256, "Wire replay requires the exact frozen state")
    const result = yield* replayRecordedTreatment(r, rt, child.storeRoot, c, operator, p, model, wires)
    const row = { label, caseId: c.id, split: c.split, panel: c.panel, operator, wireIds, tokens, elapsedMs,
      ...(p.providerTiming === providerTimingContract ? { providerTiming: providerTimingContract } : {}), ...result }
    const seen = new Set()
    yield* auditRows(child.workRoot, p, r, rt, [row], model, frozen, seen)
    yield* need(seen.size === 2 && stateHash(r, yield* rt.snapshot) === frozen.stateSha256,
      "Wire replay lost captured evidence or changed the canonical state")
    return row
  }), false)
  yield* need(session.reads.nativeSubmissions === 0, "Wire replay submitted native writes")
  const again = yield* readPrefix(root, plan, queue, { allowWireNext: true })
  yield* need(sameObservedWires(prefix, again) && canonical(wireMetadata(again.wireCandidate)) === canonical(wireMetadata(candidate)),
    "Captured wire changed during replay")
  const active = yield* freshScope(root)
  yield* need(canonical(active) === canonical(plan), "Resume plan changed before row publication")
  yield* io(() => publishResumeRecord(join(child.workRoot, "rows", `${label}.json`), session.result))
  return yield* recoverRecordedRow(root)
})

const run = root => Effect.gen(function* () {
  const plan = yield* freshScope(root), r = yield* runtime()
  const queue = yield* io(async () => queueFor(plan))
  const recoveryOptions = { allowFirstResponse: true, allowStoredRequest: true }
  const prefix = yield* readPrefix(root, plan, queue, recoveryOptions)
  const pending = prefix.storedRequestCandidate ?? prefix.firstResponseCandidate
  if (pending !== null) yield* requireManagedRecovery(root)
  yield* checkPrefixBudgets(plan, prefix)
  yield* auditCompletedRows(plan, r, prefix)
  const confirmRecovery = () => Effect.gen(function* () {
    const again = yield* readPrefix(root, plan, queue, recoveryOptions)
    const current = again.storedRequestCandidate ?? again.firstResponseCandidate
    yield* need(current !== null && current.sequence === pending.sequence &&
      current.wire?.number === pending.wire?.number &&
      canonical(current.prepared?.digests ?? null) === canonical(pending.prepared?.digests ?? null) &&
      sameObservedWires(prefix, again), "Stored response or request changed during resume")
  })
  const nextWireByArm = Object.fromEntries(arms.map(arm => [arm, prefix.byArm[arm].wires.length + 1]))
  for (const [offset, item] of queue.slice(prefix.events.length).entries()) {
    const sequence = prefix.events.length + offset
    const child = plan.children[item.arm], p = yield* childScope(child.workRoot)
    const started = performance.now(), startUtcMs = Date.now()
    const decision = item.arm === "always_reasoned" ? {selectedOperator:"reasoned", elapsedMs:null} : route(item.c.question)
    const op = decision.selectedOperator, label = labelFor(item.c,op)
    const recovered = pending?.sequence === sequence ? { wire: pending.wire, confirm: confirmRecovery,
      prepared: pending.prepared === undefined ? undefined : { ...pending.prepared,
        used: { calls: prefix.byArm[item.arm].wires.length, tokens: prefix.byArm[item.arm].tokens }, confirm: confirmRecovery }
    } : undefined
    const result = yield* runOne(child.workRoot, child.storeRoot, p, r, item.c, op, label, nextWireByArm[item.arm], recovered)
    const timing = recovered === undefined
      ? { startUtcMs, monotonicElapsedMs: performance.now() - started, route: decision }
      : { startUtcMs: null, monotonicElapsedMs: null, route: { selectedOperator: op, elapsedMs: null },
          recoveredFrom: recovered.wire === undefined ? "VERIFIED_STORED_REQUEST" : "VERIFIED_FIRST_RESPONSE" }
    const row = yield* readJson(join(child.workRoot, "rows", `${label}.json`))
    nextWireByArm[item.arm] = result.ids.at(-1) + 1
    yield* io(() => publishResumeRecord(join(root, "resume-events", resumeEventName(sequence, item.arm, item.c.id)), {
      sequence, originalIndex: item.originalIndex, arm: item.arm, caseId: item.c.id, operator: op, label, ...timing,
      rowSha256: sha256(canonical(row)), reads: result.reads
    }))
  }
  const completed = yield* readPrefix(root, plan, queue)
  yield* checkPrefixBudgets(plan, completed)
  const { events } = completed
  yield* need(events.length === queue.length, "incremental event journal incomplete")
  const summaryPath = join(root, "run-events.json")
  const previous = yield* io(() => readJsonAsync(summaryPath).catch(error => {
    if (error.code === "ENOENT") return null
    throw error
  }))
  if (previous === null) yield* save(summaryPath, { events, completedAt: new Date().toISOString() })
  else yield* need(canonical(previous.events) === canonical(events), "Completed event summary disagrees with the durable suffix")
  return { status: "RUN_COMPLETE_CHECK_PENDING", events: events.length }
})

const completedRoutingPrefix = (root, plan) => Effect.gen(function* () {
  const queue = yield* io(async () => queueFor(plan))
  const prefix = yield* readPrefix(root, plan, queue)
  yield* need(prefix.events.length === queue.length, "Cannot finalize an incomplete durable suffix")
  const combined = yield* checkPrefixBudgets(plan, prefix)
  const summary = yield* io(() => readJsonAsync(join(root, "run-events.json")).catch(error => {
    if (error.code === "ENOENT") return null
    throw error
  }))
  yield* need(summary === null || canonical(summary.events) === canonical(prefix.events),
    "Completed event summary disagrees with the durable suffix")
  const boundarySha256 = sha256(canonical({ plan, events: prefix.events, summary,
    wires: Object.fromEntries(arms.map(arm => [arm, prefix.byArm[arm].wireDigests])) }))
  return { plan, prefix, combined, boundarySha256 }
})

/** Read-only audit of the completed journal, including archived/expired scopes. */
export const verifyCompletedRoutingContinuation = root => Effect.gen(function* () {
  const { plan } = yield* boundScope(root)
  return yield* completedRoutingPrefix(root, plan)
})

const check = root => Effect.gen(function* () {
  const plan = yield* freshScope(root), r = yield* runtime(), report = {}
  const { prefix, combined } = yield* completedRoutingPrefix(root, plan)
  const reads = yield* auditCompletedRows(plan, r, prefix)
  for (const arm of arms) {
    const { wires, tokens, rows } = prefix.byArm[arm]
    report[arm] = { calls: wires.length, tokens, rows: rows.length, reads: reads[arm] }
  }
  yield* save(join(root, "summary.json"), { status: "VERIFIED_NATIVE_LIVE_ROUTING_RESUME", originalPrefix: plan.originalPrefix, continuation: report, combined, inference: protocol.inference })
  return { status: "VERIFIED_NATIVE_LIVE_ROUTING_RESUME", combined }
})

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, rootArg, sourceArg] = process.argv.slice(2)
  const root = resolve(rootArg ?? "")
  const commands = { prepare: () => prepare(root, resolve(sourceArg ?? "")), initialize: () => initialize(root),
    run: () => run(root), check: () => check(root), "inspect-prefix": () => inspectPrefix(root),
    "inspect-recorded-row": () => inspectRecordedRow(root), "recover-recorded-row": () => recoverRecordedRow(root),
    "inspect-recorded-wire": () => inspectRecordedWire(root), "recover-recorded-wire": () => recoverRecordedWire(root),
    "inspect-dispatch": () => inspectDispatch(root), "recover-recorded-response": () => recoverRecordedResponse(root) }
  const program = Object.hasOwn(commands, command) ? commands[command]() : Effect.fail(new Error("Use --help"))
  if (command === "--help" || !command) console.log("live-routing-resume.mjs prepare CONTINUATION_ROOT JOINED_ROOT | initialize CONTINUATION_ROOT | run CONTINUATION_ROOT | check CONTINUATION_ROOT | inspect-prefix CONTINUATION_ROOT | inspect-recorded-row CONTINUATION_ROOT | recover-recorded-row CONTINUATION_ROOT | inspect-recorded-wire CONTINUATION_ROOT | recover-recorded-wire CONTINUATION_ROOT | inspect-dispatch CONTINUATION_ROOT | recover-recorded-response CONTINUATION_ROOT. Runs only the 42 unobserved POSTs after joined offline recovery.")
  else { const result = await Effect.runPromise(Effect.either(program)); console.log(JSON.stringify(Either.isLeft(result) ? { status: "FAILED_OR_NOT_READY", error: String(result.left), detail: result.left.detail } : result.right)); if (Either.isLeft(result)) process.exitCode = 1 }
}
