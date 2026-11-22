#!/usr/bin/env node
/** Run only the source-pinned unobserved suffix after joined offline recovery. */
import { readFile, writeFile, mkdir, readdir, realpath, open } from "node:fs/promises"
import { resolve, join, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { io, need, json, save, boundedJson, ledger } from "./run.mjs"
import { pinsFor } from "./judgment-run.mjs"
import { client, auditRows } from "./quality-run.mjs"
import { runtime, inStore, executeQuality, stateHash } from "./quality-native.mjs"
import { actualTokens } from "./guards.mts"
import { sha256, canonical } from "./domain.mts"
import { route, protocol as originalProtocol } from "./live-routing-cost.mjs"

const self = fileURLToPath(import.meta.url)
const arms = ["always_reasoned", "fixed_router"]
const originalPlanSha256 = "8eebe42870c919705aa10558355c00d79eb2425fdf7a2c5ce7cba652787f5369"
const caps = { calls: 120, tokens: 480000 }
const prefix = { calls: 78, tokens: 232016 }
const expectedBudgetByArm = { always_reasoned: { maximumCalls: 22, maximumTokens: 125819 }, fixed_router: { maximumCalls: 20, maximumTokens: 122165 } }

export const protocol = {
  contract: "hswm-live-routing-resume/v1", sourceContract: "hswm-routing-cost-joined-audit/v1",
  originalPlanSha256, prefix, caps, maximumNewCalls: 42, maximumNewTokens: 247984,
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

const freshScope = root => Effect.gen(function* () {
  const plan = yield* readJson(join(root, "resume-plan.json")), access = yield* readJson(join(root, "resume-access.json"))
  yield* need(plan.root === root && access.revoked === false && access.expiresAt === plan.expiresAt && Date.now() < Date.parse(plan.expiresAt) && access.planSha256 === sha256(yield* read(join(root, "resume-plan.json"))), "NOT_READY: fresh scope changed, expired, or revoked")
  for (const pin of plan.pins) yield* need(sha256(yield* read(pin.path)) === pin.sha256, `NOT_READY: pinned bytes changed ${pin.path}`)
  return plan
})

const childScope = workRoot => Effect.gen(function* () {
  const root = dirname(dirname(workRoot)), parent = yield* freshScope(root), plan = yield* readJson(join(workRoot, "plan.json"))
  const child = parent.children[plan.arm]
  yield* need(plan.workRoot === workRoot && plan.resumeRoot === root && child?.workRoot === workRoot && child.resumePlanSha256 === sha256(yield* read(join(workRoot, "plan.json"))) && canonical(parent.budgetByArm[plan.arm]) === canonical({ maximumCalls: plan.maximumCalls, maximumTokens: plan.maximumTokens }) && child.sourceChildPlanSha256 === sha256(yield* read(join(plan.storeRoot, "plan.json"))), "NOT_READY: child scope differs")
  return plan
})

const syncEvent = async (path, value) => {
  const handle = await open(path, "wx", 0o600)
  try { await handle.writeFile(JSON.stringify(value, null, 2) + "\n"); await handle.sync() } finally { await handle.close() }
  const directory = await open(dirname(path), "r")
  try { await directory.sync() } finally { await directory.close() }
}

const runOne = (workRoot, storeRoot, child, r, c, op, label) => Effect.gen(function* () {
  const model = (yield* readJson(join(workRoot, "model.json"))).id
  const frozen = yield* readJson(join(storeRoot, "frozen.json")), ids = []
  const session = yield* inStore(r, storeRoot, rt => Effect.gen(function* () {
    yield* need(stateHash(r, yield* rt.snapshot) === frozen.stateSha256, "cloned frozen state changed")
    const result = yield* executeQuality(r, rt, c, op, child, model, client(workRoot, child, r, model, label, ids, () => childScope(workRoot)))
    yield* need(ids.length === result.stages.length && ids.length >= 1, "missing observed provider step")
    let tokens = 0, elapsedMs = 0
    for (const id of ids) { const response = yield* readJson(join(workRoot, "wire", `${id}-response.json`)); tokens += bytesUsage(response.response); elapsedMs += response.elapsedMs }
    yield* save(join(workRoot, "rows", `${label}.json`), { label, caseId: c.id, split: c.split, panel: c.panel, operator: op, wireIds: ids, tokens, elapsedMs, ...result })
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
  const pins = yield* io(() => pinsFor([self, resolve("_research/completion_evidence_learning_v1/quality-run.mjs"), resolve("_research/completion_evidence_learning_v1/quality-native.mjs"), resolve("_research/completion_evidence_learning_v1/live-routing-cost.mjs")]))
  for (const pin of pins) yield* io(async () => writeFile(join(root, "implementation", pin.sha256), await readFile(pin.path), { flag: "wx", mode: 0o600 }))
  const expiresAt = new Date(Date.now() + protocol.maximumWallMs).toISOString(), children = {}
  for (const arm of arms) {
    const storeRoot = recovery.children[arm].root, workRoot = join(root, "continuation", arm), max = budgetByArm[arm], sourcePlan = yield* readJson(join(storeRoot, "plan.json"))
    yield* io(() => mkdir(workRoot, { mode: 0o700 }))
    for (const name of ["rows", "wire", "events"]) yield* io(() => mkdir(join(workRoot, name), { mode: 0o700 }))
    const frozen = yield* readJson(join(storeRoot, "frozen.json"))
    yield* need(sha256(canonical(sourcePlan.programs)) === originalPlan.programsSha256, `frozen program binding differs for ${arm}`)
    const child = { contract: protocol.contract, arm, resumeRoot: root, workRoot, storeRoot, sourceOriginalRoot: recovery.original_root, originalPlanSha256, sourceFrozenStateSha256: recovery.children[arm].source_frozen_state_sha256, sourceCloneInventorySha256: recovery.children[arm].clone_inventory_sha256 ?? null, transport: originalPlan.transport, presentation: originalPlan.presentation, maxTokens: originalPlan.maxTokens, sampling: originalPlan.sampling, programs: sourcePlan.programs, evaluator: "SCIFACT_LABEL_AND_RATIONALE/v2", shortEvaluator: sourcePlan.shortEvaluator, cases: remaining[arm], maximumCalls: max.maximumCalls, maximumTokens: max.maximumTokens, pins, expiresAt }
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

const eventFiles = async root => (await readdir(join(root, "resume-events"))).filter(name => name.endsWith(".json")).sort()
const assertResumePrefix = async (workRoot, arm, events) => {
  const rows = []
  for (const name of (await readdir(join(workRoot, "rows"))).filter(name => name.endsWith(".json")).sort()) rows.push(await readJsonAsync(join(workRoot, "rows", name)))
  const eventCases = new Set(events.filter(event => event.arm === arm).map(event => event.caseId))
  if (rows.length !== eventCases.size || rows.some(row => !eventCases.has(row.caseId))) throw new Error(`row/event journal mismatch for ${arm}`)
  const ids = new Set(rows.flatMap(row => row.wireIds))
  const names = await readdir(join(workRoot, "wire"))
  const requests = names.filter(name => /^\d+-request\.json$/.test(name)).map(name => Number(name.split("-")[0])).sort((a, b) => a - b)
  const responses = names.filter(name => /^\d+-response\.json$/.test(name)).map(name => Number(name.split("-")[0])).sort((a, b) => a - b)
  if (requests.length !== responses.length || !requests.every((id, index) => id === index + 1 && responses[index] === id) || requests.length !== ids.size || requests.some(id => !ids.has(id))) throw new Error(`unmaterialized or ambiguous continuation wire prefix for ${arm}`)
}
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

const run = root => Effect.gen(function* () {
  const plan = yield* freshScope(root), r = yield* runtime(), prior = []
  for (const name of yield* io(() => eventFiles(root))) prior.push(yield* readJson(join(root, "resume-events", name)))
  for (const arm of arms) yield* io(() => assertResumePrefix(plan.children[arm].workRoot, arm, prior))
  const done = new Set(prior.map(event => `${event.arm}\u0000${event.caseId}`))
  const queue = yield* io(async () => buildResumeQueue(plan.originalCases,
    Object.fromEntries(arms.map(arm => [arm, plan.children[arm].remainingCaseIds]))))
  for (const [sequence, item] of queue.entries()) {
    const key = `${item.arm}\u0000${item.c.id}`
    if (done.has(key)) continue
    const child = plan.children[item.arm], p = yield* childScope(child.workRoot)
    const started = performance.now(), startUtcMs = Date.now()
    const decision = item.arm === "always_reasoned" ? {selectedOperator:"reasoned", elapsedMs:null} : route(item.c.question)
    const op = decision.selectedOperator, label = labelFor(item.c,op)
    const result = yield* runOne(child.workRoot, child.storeRoot, p, r, item.c, op, label), durationMs = performance.now()-started, row = yield* readJson(join(child.workRoot, "rows", `${label}.json`))
    yield* io(() => syncEvent(join(root, "resume-events", `${String(sequence).padStart(3, "0")}-${item.arm}-${item.c.id}.json`), { sequence, originalIndex: item.originalIndex, startUtcMs, route: decision, arm: item.arm, caseId: item.c.id, operator: op, label, monotonicElapsedMs: durationMs, rowSha256: sha256(canonical(row)), reads: result.reads }))
  }
  const events = []
  for (const name of yield* io(() => eventFiles(root))) events.push(yield* readJson(join(root, "resume-events", name)))
  yield* need(events.length === queue.length, "incremental event journal incomplete")
  yield* save(join(root, "run-events.json"), { events, completedAt: new Date().toISOString() })
  return { status: "RUN_COMPLETE_CHECK_PENDING", events: events.length }
})

const check = root => Effect.gen(function* () {
  const plan = yield* freshScope(root), r = yield* runtime(), combined = { ...plan.originalPrefix }, report = {}
  for (const arm of arms) {
    const child = plan.children[arm], p = yield* childScope(child.workRoot), rows = []
    for (const name of yield* io(() => readdir(join(child.workRoot, "rows")))) if (name.endsWith(".json")) rows.push(yield* readJson(join(child.workRoot, "rows", name)))
    const expected = p.cases.map(c => labelFor(c, arm === "always_reasoned" ? "reasoned" : route(c.question).selectedOperator))
    yield* need(rows.length === expected.length && new Set(rows.map(row => row.label)).size === expected.length && expected.every(label => rows.some(row => row.label === label)), `suffix rows incomplete ${arm}`)
    const model = (yield* readJson(join(child.workRoot, "model.json"))).id, frozen = yield* readJson(join(child.workRoot, "frozen.json")), seen = new Set()
    const audited = yield* inStore(r, child.storeRoot, rt => auditRows(child.workRoot, p, r, rt, rows, model, frozen, seen), true), usage = yield* ledger(child.workRoot)
    yield* need(seen.size === usage.calls && usage.calls <= p.maximumCalls && usage.tokens <= p.maximumTokens, `suffix wire/cap mismatch ${arm}`)
    combined.calls += usage.calls; combined.tokens += usage.tokens
    report[arm] = { ...usage, rows: rows.length, reads: audited.reads }
  }
  yield* need(combined.calls <= caps.calls && combined.tokens <= caps.tokens, "combined source and suffix cap exceeded")
  yield* save(join(root, "summary.json"), { status: "VERIFIED_NATIVE_LIVE_ROUTING_RESUME", originalPrefix: plan.originalPrefix, continuation: report, combined, inference: protocol.inference })
  return { status: "VERIFIED_NATIVE_LIVE_ROUTING_RESUME", combined }
})

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, rootArg, sourceArg] = process.argv.slice(2)
  const root = resolve(rootArg ?? "")
  const program = command === "prepare" ? prepare(root, resolve(sourceArg ?? "")) : command === "initialize" ? initialize(root) : command === "run" ? run(root) : command === "check" ? check(root) : Effect.fail(new Error("Use --help"))
  if (command === "--help" || !command) console.log("live-routing-resume.mjs prepare CONTINUATION_ROOT JOINED_ROOT | initialize CONTINUATION_ROOT | run CONTINUATION_ROOT | check CONTINUATION_ROOT. Runs only the 42 unobserved POSTs after joined offline recovery.")
  else { const result = await Effect.runPromise(Effect.either(program)); console.log(JSON.stringify(Either.isLeft(result) ? { status: "FAILED_OR_NOT_READY", error: String(result.left), detail: result.left.detail } : result.right)); if (Either.isLeft(result)) process.exitCode = 1 }
}
