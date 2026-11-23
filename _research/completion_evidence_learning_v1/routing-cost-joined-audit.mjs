#!/usr/bin/env node
/**
 * Recover and join a partially materialized routing-cost audit without another
 * provider call for archived responses.  Original artifacts remain read-only.
 *
 * Commands:
 *   prepare NEW_MANAGED_ROOT ORIGINAL_ROOT
 *   recover CONTINUATION_ROOT
 *   rehearse-recovery ORIGINAL_ROOT
 *   rehearse-reasoned-recovery ORIGINAL_ROOT
 *   preview-suffix ORIGINAL_ROOT
 *   rehearse-suffix ORIGINAL_ROOT
 *   tokenize-suffix ORIGINAL_ROOT TOKENIZER_DIRECTORY
 *   verify-prefix ORIGINAL_ROOT
 *   bound-prefix ORIGINAL_ROOT
 *   bound-suffix ORIGINAL_ROOT TOKENIZER_DIRECTORY
 *   compare-prefix ORIGINAL_ROOT
 *   compare-shared-analysis ORIGINAL_ROOT JOINED_ROOT RESUME_ROOT
 *   bound-observable-subrules ORIGINAL_ROOT JOINED_ROOT RESUME_ROOT
 *   compare-held-judgments ORIGINAL_ROOT JOINED_ROOT RESUME_ROOT [TOKENIZER_DIRECTORY]
 *   rehearse-shared-judgments ORIGINAL_ROOT JOINED_ROOT RESUME_ROOT TOKENIZER_DIRECTORY
 *   rehearse-durable-shared-judgments ORIGINAL_ROOT JOINED_ROOT RESUME_ROOT TOKENIZER_DIRECTORY LEDGER_ROOT prefix|resume
 *   join ORIGINAL_ROOT CONTINUATION_ROOT RESUME_ROOT [--write]
 *
 * `recover` only replays archived request/response bytes through a cloned
 * frozen store.  It rejects extra or unmatched original wire files.  It does
 * not call fetch or the provider.  A separate continuation runner may add the
 * remaining live rows under CONTINUATION_ROOT; `join` then audits the union.
 */
import { readFile, writeFile, mkdir, readdir, realpath, cp, lstat } from "node:fs/promises"
import { resolve, join, dirname, basename } from "node:path"
import { pathToFileURL } from "node:url"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { io, need, json, save, cloneNativeStore } from "./run.mjs"
import { runtime, inStore, stateHash } from "./quality-native.mjs"
import { executeQuality } from "./quality-native.mjs"
import { auditRows } from "./quality-run.mjs"
import { sha256, canonical } from "./domain.mts"
import { actualTokens } from "./guards.mts"
import { judgmentProtocol } from "./judgment-domain.mts"
import { reassess } from "./routing-cost-response-assessment.mjs"
import { boundRoutingPrefix, boundRoutingSuffix } from "./routing-cost-prefix-bounds.mjs"
import { compareObservedReasonedPairs } from "./routing-cost-pair-diagnostics.mjs"
import { beforeDispatchFeatures, observedRoutingSubruleEnvelope } from "./routing-cost-observable-subrules.mjs"
import { captureJudgmentWithHeldAnalysis, captureJudgmentWithRecordedAnalysis, readRecordedAnalysisEvidence,
  rehearseDurableSharedJudgmentFlow, rehearseSharedJudgmentFlow, replayRecordedTreatment, withMemoryEvidence } from "./routing-cost-archive-replay.mjs"
import { buildResumeQueue, protocol as resumeProtocol, verifyCompletedRoutingContinuation } from "./live-routing-resume.mjs"
import { checkFirstRequest, checkJudgmentRequest, interceptFirstRequest, rehearsalAnalysis, rehearsalResponse, rehearsalResponses } from "./routing-cost-remaining-preview.mjs"
import { loadRoutingTokenizer, remainingTokenThreshold, sharedAnalysisTokenBudget, tokenizerIdentity, verifyObservedPromptTokens } from "./routing-cost-local-tokenizer.mjs"
import { measuredProviderElapsed, providerTimingContract } from "./routing-cost-resume-prefix.mjs"

const self = pathToFileURL(resolve(process.argv[1] ?? "")).href
const arms = ["always_reasoned", "fixed_router"]
const contract = "hswm-routing-cost-joined-audit/v1"

const files = async (path, expression) => (await readdir(path)).filter(name => expression.test(name)).sort()
const body = async path => new Uint8Array(await readFile(path))
const write = (path, value) => save(path, value)

const physicalChild = (original, arm) => resolve(original, arm)
const expectedLabel = (arm, c) => `${c.id}-${arm === "always_reasoned" ? "reasoned" : route(c.question)}`
const route = question => beforeDispatchFeatures(question).eligible ? "direct" : "reasoned"
export const recoveryEvaluator = plan => {
  if (plan?.evaluator !== judgmentProtocol.evaluator) throw new Error("recovery evaluator differs from canonical judgment protocol")
  return plan.evaluator
}

const readOriginal = root => Effect.gen(function* () {
  const plan = yield* json(join(root, "plan.json")), access = yield* json(join(root, "access.json"))
  yield* need(plan.contract === "hswm-live-routing-cost/v1" && plan.root === root && access.planSha256 === sha256(yield* io(() => readFile(join(root, "plan.json")))), "original plan/access mismatch")
  yield* need(Array.isArray(plan.cases) && plan.cases.length === 30 && plan.children && arms.every(arm => plan.children[arm]?.root === physicalChild(root, arm)), "unexpected original cohort/children")
  for (const arm of arms) {
    const bytes = yield* io(() => readFile(join(physicalChild(root, arm), "plan.json")))
    yield* need(sha256(bytes) === plan.children[arm].planSha256, `archived child plan differs: ${arm}`)
  }
  for (const pin of plan.pins) {
    const bytes = yield* io(() => readFile(pin.path))
    yield* need(sha256(bytes) === pin.sha256, `archived implementation no longer matches: ${pin.path}`)
  }
  return plan
})

const rawWire = child => Effect.gen(function* () {
  const responses = yield* io(() => files(join(child, "wire"), /^\d+-response\.json$/))
  const requests = yield* io(() => files(join(child, "wire"), /^\d+-request\.json$/))
  yield* need(requests.length === responses.length, "request/response count mismatch")
  const result = []
  for (const name of responses) {
    const number = Number(name.slice(0, name.indexOf("-"))), prefix = join(child, "wire", String(number))
    const request = yield* json(`${prefix}-request.json`), response = yield* json(`${prefix}-response.json`)
    const requestBody = yield* io(() => readFile(`${prefix}-request.body`)), responseBody = yield* io(() => readFile(`${prefix}-response.body`))
    yield* need(canonical(JSON.parse(new TextDecoder().decode(requestBody))) === canonical(request), `request body differs at ${number}`)
    yield* need(canonical(JSON.parse(new TextDecoder().decode(responseBody))) === canonical(response.response), `response body differs at ${number}`)
    result.push({ number, request, response, requestBody, responseBody })
  }
  result.sort((a, b) => a.number - b.number)
  yield* need(result.every((row, index) => row.number === index + 1), "non-contiguous original wire")
  return result
})

const existingRows = child => Effect.gen(function* () {
  const rows = []
  for (const name of yield* io(() => files(join(child, "rows"), /\.json$/))) rows.push(yield* json(join(child, "rows", name)))
  return rows
})

const rawDetail = (child, row, useDirectTiming = false) => Effect.gen(function* () {
  let inputTokens = 0, outputTokens = 0, totalTokens = 0, providerElapsedMs = 0
  for (const id of row.wireIds) {
    const prefix = join(child, "wire", String(id)), envelope = yield* json(`${prefix}-response.json`)
    const raw = yield* io(() => readFile(`${prefix}-response.body`))
    yield* need(canonical(JSON.parse(new TextDecoder().decode(raw))) === canonical(envelope.response), `response body differs at ${id}`)
    const usage = envelope.response?.usage
    yield* need(Number.isFinite(usage?.prompt_tokens) && Number.isFinite(usage?.completion_tokens) && Number.isFinite(usage?.total_tokens) &&
      usage.prompt_tokens + usage.completion_tokens === usage.total_tokens && (useDirectTiming || Number.isFinite(envelope.elapsedMs)),
      `invalid provider usage at ${id}`)
    inputTokens += usage.prompt_tokens; outputTokens += usage.completion_tokens; totalTokens += usage.total_tokens
    providerElapsedMs += useDirectTiming ? yield* io(() => measuredProviderElapsed(join(child, "wire"), id)) : envelope.elapsedMs
  }
  yield* need(totalTokens === row.tokens, `row token total differs from raw wire for ${row.label}`)
  return { inputTokens, outputTokens, totalTokens, providerElapsedMs }
})

const validatePrefix = (original, arm, r) => Effect.gen(function* () {
  const child = physicalChild(original, arm), p = yield* json(join(child, "plan.json")), model = yield* json(join(child, "model.json")), frozen = yield* json(join(child, "frozen.json")), rows = yield* existingRows(child), seen = new Set()
  const reads = yield* inStore(r, child, rt => auditRows(child, p, r, rt, rows, model.id, frozen, seen), true)
  const raw = yield* rawWire(child)
  const used = new Set(rows.flatMap(row => row.wireIds))
  return { arm, child, plan: p, model, frozen, rows, raw, used, reads }
})

const snapshotPrefix = (original, arm) => Effect.gen(function* () {
  const child = physicalChild(original, arm), plan = yield* json(join(child, "plan.json")), model = yield* json(join(child, "model.json")), frozen = yield* json(join(child, "frozen.json")), rows = yield* existingRows(child), raw = yield* rawWire(child)
  const used = new Set(rows.flatMap(row => row.wireIds))
  return { arm, child, plan, model, frozen, rows, raw, used }
})

const orphanGroup = prefix => {
  const orphan = prefix.raw.filter(item => !prefix.used.has(item.number))
  if (orphan.length === 0) return null
  const labels = new Set(orphan.map(item => item.response.label))
  if (labels.size !== 1) throw new Error("orphan wires span labels")
  const label = [...labels][0]
  if (!label.endsWith("-direct") || orphan.length !== 2) throw new Error("only one two-stage direct orphan is recoverable")
  return { label, wires: orphan }
}

export const auditWireUsage = (raw, rows) => {
  const labelsByWire = new Map()
  for (const row of rows) {
    for (const id of row.wireIds) {
      if (labelsByWire.has(id)) throw new Error(`Duplicate row attribution for wire ${id}`)
      labelsByWire.set(id, row.label)
    }
  }
  let tokens = 0
  for (const wire of raw) {
    if (!labelsByWire.has(wire.number) || labelsByWire.get(wire.number) !== wire.response.label) {
      throw new Error(`Wire ${wire.number} has no matching row attribution`)
    }
    labelsByWire.delete(wire.number)
    tokens += actualTokens(wire.response.response)
  }
  if (labelsByWire.size !== 0) throw new Error("Row attribution references missing wire")
  return { calls: raw.length, tokens }
}

export const enforceCostBudget = (usage, limits, scope) => {
  const { maximumCalls, maximumTokens } = limits
  if (![maximumCalls, maximumTokens].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error(`Missing or invalid cost budget for ${scope}`)
  }
  if (usage.calls > maximumCalls || usage.tokens > maximumTokens) {
    throw new Error(`Cost budget exceeded for ${scope}: ${usage.calls}/${maximumCalls} calls, ${usage.tokens}/${maximumTokens} tokens`)
  }
}

const prepare = (root, original) => Effect.gen(function* () {
  yield* need(!!process.env.STORAGE_ARTIFACT_DIR && (yield* io(() => realpath(dirname(root)))) === (yield* io(() => realpath(process.env.STORAGE_ARTIFACT_DIR))), "continuation must be a managed artifact child")
  const source = yield* io(() => realpath(original)), plan = yield* readOriginal(source), prefixes = []
  for (const arm of arms) prefixes.push(yield* snapshotPrefix(source, arm))
  const fixed = prefixes.find(value => value.arm === "fixed_router"), recovered = fixed && orphanGroup(fixed)
  yield* need(recovered !== null, "expected fixed-router direct orphan not found")
  const complete = Object.fromEntries(prefixes.map(prefix => [prefix.arm, new Set(prefix.rows.map(row => row.caseId))]))
  const remaining = Object.fromEntries(arms.map(arm => [arm,
    plan.cases.filter(c => !complete[arm].has(c.id) && !(arm === "fixed_router" && c.id === recovered.label.slice(0, -"-direct".length)))
  ]))
  yield* io(() => mkdir(root, { mode: 0o700 }))
  const children = {}
  for (const arm of arms) {
    const child = join(root, arm)
    yield* io(() => mkdir(join(child, "stores"), { recursive: true, mode: 0o700 }))
    for (const name of ["rows", "wire", "recovered-rows"]) yield* io(() => mkdir(join(child, name), { mode: 0o700 }))
    const clone = yield* io(() => cloneNativeStore(join(physicalChild(source, arm), "stores", "frozen"), join(child, "stores", "frozen")))
    const sourcePlan = prefixes.find(prefix => prefix.arm === arm).plan
    yield* write(join(child, "plan.json"), { ...sourcePlan, root: child, parentRoot: root, cases: remaining[arm], evaluator: judgmentProtocol.evaluator,
      source_original_root: source, source_original_plan_sha256: sha256(yield* io(() => readFile(join(source, "plan.json"))) ) })
    yield* write(join(child, "model.json"), prefixes.find(prefix => prefix.arm === arm).model)
    yield* write(join(child, "frozen.json"), prefixes.find(prefix => prefix.arm === arm).frozen)
    children[arm] = { root: child, source_frozen_state_sha256: prefixes.find(prefix => prefix.arm === arm).frozen.stateSha256,
      clone_inventory_sha256: clone.inventorySha256, remaining_case_ids: remaining[arm].map(c => c.id) }
    yield* io(() => mkdir(join(root, "continuation", arm, "rows"), { recursive: true, mode: 0o700 }))
    yield* io(() => mkdir(join(root, "continuation", arm, "wire"), { recursive: true, mode: 0o700 }))
    yield* io(() => mkdir(join(root, "continuation", arm, "events"), { recursive: true, mode: 0o700 }))
  }
  const originalAccess = yield* json(join(source, "access.json"))
  const recovery = { contract, root, original_root: source, original_plan_sha256: sha256(yield* io(() => readFile(join(source, "plan.json")))), original_access: { revoked: originalAccess.revoked, expires_at: originalAccess.expiresAt, plan_sha256: originalAccess.planSha256 }, created_at: new Date().toISOString(),
    recovered: { arm: "fixed_router", label: recovered.label, original_wire_ids: recovered.wires.map(wire => wire.number), original_wire_sha256: recovered.wires.map(wire => sha256(wire.responseBody)) },
    prefix: Object.fromEntries(prefixes.map(prefix => [prefix.arm, { rows: prefix.rows.length, wires: prefix.raw.length, source_store_sha256: prefix.frozen.stateSha256 }])),
    all_cases: plan.cases, children, status: "PREPARED_NO_NETWORK" }
  yield* write(join(root, "recovery-plan.json"), recovery)
  return recovery
})

const recover = root => Effect.gen(function* () {
  const plan = yield* json(join(root, "recovery-plan.json")), r = yield* runtime(), fixedRoot = join(root, "fixed_router")
  const originalFixed = yield* validatePrefix(plan.original_root, "fixed_router", r), orphan = orphanGroup(originalFixed)
  yield* need(orphan !== null && orphan.label === plan.recovered.label && canonical(orphan.wires.map(wire => wire.number)) === canonical(plan.recovered.original_wire_ids), "archived orphan changed")
  const p = yield* json(join(fixedRoot, "plan.json")), model = yield* json(join(fixedRoot, "model.json")), frozen = yield* json(join(fixedRoot, "frozen.json")), caseId = orphan.label.slice(0, -"-direct".length), c = originalFixed.plan.cases.find(value => value.id === caseId)
  yield* io(async () => recoveryEvaluator(p))
  yield* need(c !== undefined && route(c.question) === "direct", "orphan case is not frozen direct route")
  const started = performance.now(), session = yield* inStore(r, fixedRoot, rt =>
    replayRecordedTreatment(r, rt, fixedRoot, c, "direct", p, model.id, orphan.wires), false)
  yield* need(session.reads.nativeSubmissions === 0 && session.result?.assessment !== undefined, "archived replay changed frozen state or lacked assessment")
  const result = session.result
  const wireIds = orphan.wires.map(wire => wire.number), tokens = orphan.wires.reduce((sum, wire) => sum + actualTokens(wire.response.response), 0), elapsedMs = orphan.wires.reduce((sum, wire) => sum + wire.response.elapsedMs, 0)
  const row = { label: orphan.label, caseId, split: c.split, panel: c.panel, operator: "direct", wireIds, tokens, elapsedMs, recovered_from: { root: plan.original_root, wire_ids: wireIds, mode: "ARCHIVED_RESPONSE_REPLAY_NO_NETWORK" }, ...result }
  yield* write(join(fixedRoot, "recovered-rows", `${orphan.label}.json`), row)
  yield* write(join(root, "recovered-row.json"), { contract: "hswm-live-routing-recovered-row/v1", original_plan_sha256: plan.original_plan_sha256, arm: "fixed_router", row })
  yield* write(join(root, "recovery-result.json"), { status: "RECOVERED_ARCHIVED_DIRECT_ROW", label: orphan.label, wireIds, tokens, providerElapsedMs: elapsedMs, recoveryElapsedMs: performance.now() - started })
  return row
})

const rehearseRecovery = (original, operator = "direct") => Effect.gen(function* () {
  const r = yield* runtime(), source = yield* io(() => realpath(original))
  const plan = yield* readOriginal(source)
  const arm = operator === "direct" ? "fixed_router" : "always_reasoned"
  const prefix = yield* validatePrefix(source, arm, r)
  const reference = operator === "reasoned"
    ? prefix.rows.find(row => row.operator === operator && row.status === "COMPLETE" && row.wireIds.length === 2) : undefined
  const orphan = operator === "direct" ? yield* io(async () => orphanGroup(prefix)) : null
  const label = reference?.label ?? orphan?.label
  const c = plan.cases.find(item => expectedLabel(arm, item) === label)
  yield* need(c !== undefined && (operator !== "direct" || route(c.question) === "direct"), "Archived replay does not name a locked treatment")
  const wires = reference ? reference.wireIds.map(id => prefix.raw.find(wire => wire.number === id)) : orphan.wires
  const repaired = { ...prefix.plan, evaluator: judgmentProtocol.evaluator }
  yield* io(async () => recoveryEvaluator(repaired))
  const session = yield* inStore(r, prefix.child, rt => withMemoryEvidence(rt,
    temporary => replayRecordedTreatment(r, temporary, prefix.child, c, operator, repaired, prefix.model.id, wires)), true)
  yield* need(session.reads.nativeSubmissions === 0, "Rehearsal unexpectedly submitted native writes")
  const result = session.result
  if (reference) yield* need(canonical(result.assessment) === canonical(reference.assessment),
    "Replayed reasoned assessment differs from the original saved row")
  return { status: "ARCHIVE_RECOVERY_REHEARSED", operator, matchingRequestBodies: wires.length,
    originalAnalysisTraceSha256: result.analysis.traceSha256, nativeSubmissions: session.reads.nativeSubmissions,
    archivedTokens: wires.reduce((sum, wire) => sum + actualTokens(wire.response.response), 0),
    assessment: { grounded: result.assessment.correct, labelCorrect: result.assessment.labelCorrect },
    materializedRow: false, newCalls: 0 }
})

const previewRequest = (r, rt, c, operator, plan, model, tokenize) => withMemoryEvidence(rt, temporary => Effect.gen(function* () {
  const probe = interceptFirstRequest()
  const result = yield* Effect.either(executeQuality(r, temporary, c, operator, plan, model, probe.http))
  return yield* io(async () => {
    const captured = probe.finish(result)
    const checked = checkFirstRequest(captured, c, operator, plan, model)
    return tokenize === undefined ? checked :
      { ...checked, calibratedPromptTokens: tokenize(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(captured.body))).length }
  })
}))

const rehearseTreatment = (r, rt, c, operator, plan, model) => withMemoryEvidence(rt, temporary => Effect.gen(function* () {
  const transport = rehearsalResponses(c, operator, model)
  const result = yield* executeQuality(r, temporary, c, operator, plan, model, transport.http)
  const wires = yield* io(async () => transport.finish())
  const first = yield* io(async () => checkFirstRequest(wires[0], c, operator, plan, model))
  const second = yield* io(async () => checkJudgmentRequest(wires[1], c, operator, plan, model, result.analysis))
  yield* need(result.status === "COMPLETE" && result.stages.length === 2 && result.analysis.text === rehearsalAnalysis &&
    result.stages[0].phase === "ANALYZE" && result.stages[1].phase === (operator === "reasoned" ? "CLASSIFY" : "JUDGE") &&
    typeof result.assessment?.correct === "boolean" && typeof result.assessment?.labelCorrect === "boolean",
  "Rehearsal did not produce both native stages and an evaluation")
  for (const [i, stage] of result.stages.entries()) {
    const trace = stage.result.execution.trace
    const storedRequest = yield* temporary.readContent(trace.transport.request)
    const storedResponse = yield* temporary.readContent(trace.transport.response)
    yield* need(Buffer.from(storedRequest).equals(wires[i].body) && Buffer.from(storedResponse).equals(wires[i].response),
      "Rehearsed stage lost its native wire evidence")
  }
  yield* need(result.analysis.traceSha256 === result.stages[0].result.execution.trace.traceContent.sha256,
    "Rehearsal judgment did not consume the exact analysis trace")
  return { ...first, judgmentRequestSha256: second.requestSha256, scriptResponses: 2, assessmentConstructed: true }
}))

const previewSuffix = (original, tokenizerDirectory, rehearse = false) => Effect.gen(function* () {
  const r = yield* runtime(), source = yield* io(() => realpath(original))
  const plan = yield* readOriginal(source)
  const planSha256 = sha256(yield* io(() => readFile(join(source, "plan.json"))))
  yield* need(planSha256 === resumeProtocol.originalPlanSha256, "Preview requires the registered original plan")
  const tokenize = tokenizerDirectory === undefined ? undefined : yield* io(() => loadRoutingTokenizer(tokenizerDirectory))
  const prefixes = {}, remaining = {}, rows = [], calibration = [], observedTokens = {}
  const prefix = { calls: 0, tokens: 0 }
  let calibratedWires = 0, measuredContextLimit = Infinity
  let archivedPartner
  for (const arm of arms) {
    const part = yield* validatePrefix(source, arm, r)
    if (tokenize !== undefined) {
      for (const wire of part.raw) {
        const remote = yield* json(join(part.child, "wire", `${wire.number}-tokens.json`))
        const limit = yield* io(async () => verifyObservedPromptTokens(tokenize, wire.request, remote, wire.response.response.usage.prompt_tokens))
        measuredContextLimit = Math.min(measuredContextLimit, limit)
        calibratedWires++
      }
    }
    const orphan = yield* io(async () => orphanGroup(part))
    yield* need((arm === "fixed_router") === (orphan !== null), "Unexpected orphan distribution in the frozen prefix")
    const accounted = [...part.rows]
    if (orphan !== null) {
      const c = plan.cases.find(item => expectedLabel(arm, item) === orphan.label)
      yield* need(c !== undefined && route(c.question) === "direct", "Unbound archived direct case")
      accounted.push({ caseId: c.id, label: orphan.label, wireIds: orphan.wires.map(wire => wire.number) })
      const wire = orphan.wires[0]
      const body = wire.requestBody
      archivedPartner = { arm, caseId: c.id, panel: c.panel, operator: "direct",
        requestSha256: sha256(body), requestBytes: body.byteLength,
        ...(tokenize === undefined ? {} : { calibratedPromptTokens: wire.response.response.usage.prompt_tokens }) }
    }
    const seen = new Set(accounted.map(row => row.caseId))
    yield* need(seen.size === accounted.length && accounted.every(row =>
      plan.cases.some(c => c.id === row.caseId && expectedLabel(arm, c) === row.label)), "Observed case identity differs")
    const usage = yield* io(async () => auditWireUsage(part.raw, accounted))
    yield* io(async () => enforceCostBudget(usage, part.plan, arm))
    if (tokenize !== undefined) {
      const wireById = new Map(part.raw.map(wire => [wire.number, actualTokens(wire.response.response)]))
      const caseById = new Map(plan.cases.map(c => [c.id, c]))
      observedTokens[arm] = Object.fromEntries(["primary", "trigger"].map(panel => [panel, accounted
        .filter(row => caseById.get(row.caseId).panel === panel)
        .reduce((sum, row) => sum + row.wireIds.reduce((cost, id) => cost + wireById.get(id), 0), 0)]))
    }
    prefix.calls += usage.calls
    prefix.tokens += usage.tokens
    prefixes[arm] = part
    remaining[arm] = plan.cases.filter(c => !seen.has(c.id)).map(c => c.id)
  }
  yield* need(canonical(prefix) === canonical(resumeProtocol.prefix), "Preview prefix differs from the registered usage")
  if (tokenize !== undefined) yield* need(calibratedWires === prefix.calls, "Local tokenizer did not reproduce the full archive")
  const queue = yield* io(async () => buildResumeQueue(plan.cases, remaining))
  for (const arm of arms) {
    const part = prefixes[arm]
    const childPlan = { ...part.plan, transport: plan.transport, presentation: plan.presentation, maxTokens: plan.maxTokens,
      sampling: plan.sampling, evaluator: judgmentProtocol.evaluator }
    const session = yield* inStore(r, part.child, rt => Effect.gen(function* () {
      yield* need(stateHash(r, yield* rt.snapshot) === part.frozen.stateSha256, "Preview source is not the exact frozen state")
      const reference = part.rows[0]
      const referenceCase = plan.cases.find(c => c.id === reference.caseId)
      const referenceWire = part.raw.find(wire => wire.number === reference.wireIds[0])
      const control = yield* previewRequest(r, rt, referenceCase, reference.operator, childPlan, part.model.id)
      yield* need(control.requestSha256 === sha256(referenceWire.requestBody), "First-request preview fails its archived byte control")
      calibration.push({ arm, matchesArchivedBytes: true })
      for (const { c, originalIndex } of queue.filter(item => item.arm === arm)) {
        const operator = arm === "always_reasoned" ? "reasoned" : route(c.question)
        const result = rehearse
          ? yield* rehearseTreatment(r, rt, c, operator, childPlan, part.model.id)
          : yield* previewRequest(r, rt, c, operator, childPlan, part.model.id, tokenize)
        if (tokenize !== undefined) yield* need(result.calibratedPromptTokens + plan.maxTokens <= measuredContextLimit,
          "Calibrated first prompt and output cap exceed the historical context window")
        rows.push({ arm, caseId: c.id, panel: c.panel, operator, originalIndex, ...result })
      }
    }), true)
    yield* need(session.reads.nativeSubmissions === 0, "Preview wrote to its frozen source")
  }
  rows.sort((a, b) => a.originalIndex - b.originalIndex)
  const routerByCase = new Map([...rows.filter(row => row.arm === "fixed_router"), archivedPartner].map(row => [row.caseId, row]))
  const pairedFirstRequests = rows.filter(row => row.arm === "always_reasoned").map(baseline => {
    const routed = routerByCase.get(baseline.caseId)
    return { caseId: baseline.caseId, panel: baseline.panel, operator: routed.operator,
      baselineBytes: baseline.requestBytes, routerBytes: routed.requestBytes,
      routerFromArchive: routed === archivedPartner, sameBytes: baseline.requestSha256 === routed.requestSha256,
      ...(tokenize === undefined ? {} : { baselinePromptTokens: baseline.calibratedPromptTokens, routerPromptTokens: routed.calibratedPromptTokens }) }
  })
  const firstTokens = (arm, panel) => rows.filter(row => row.arm === arm && (panel === undefined || row.panel === panel))
    .reduce((sum, row) => sum + row.calibratedPromptTokens, 0)
  const tokenSummary = tokenize === undefined ? undefined : {
    ...tokenizerIdentity, calibratedWires, measuredContextLimit,
    firstPromptTokensByArm: Object.fromEntries(arms.map(arm => [arm, firstTokens(arm)])),
    conditionalOtherTokenThresholdByPanel: Object.fromEntries(["primary", "trigger"].map(panel => [panel,
      remainingTokenThreshold(observedTokens.always_reasoned[panel], observedTokens.fixed_router[panel],
        firstTokens("always_reasoned", panel), firstTokens("fixed_router", panel))]))
  }
  return { status: rehearse ? "SUFFIX_SCRIPTED_REHEARSAL_COMPLETE" : "SUFFIX_FIRST_REQUESTS_PREVIEWED",
    planSha256, calibration, rows, rowsSha256: sha256(canonical(rows)),
    ...(rehearse ? { scriptedResponses: rows.reduce((sum, row) => sum + row.scriptResponses, 0),
      assessmentsConstructed: rows.filter(row => row.assessmentConstructed).length } : {}),
    pairedFirstRequests,
    ...(tokenSummary === undefined ? {} : { tokenizer: tokenSummary }),
    remainingByArm: Object.fromEntries(arms.map(arm => [arm, remaining[arm].length])),
    remainingMaximumCalls: resumeProtocol.maximumNewCalls, remainingMaximumTokens: resumeProtocol.maximumNewTokens,
    scope: rehearse ? "SYNTHETIC_PROTOCOL_EVIDENCE_ONLY; NO_TOKENIZER_OR_PROVIDER_TRANSMISSION" :
      tokenize === undefined ? "FIRST_REQUEST_BYTES_ONLY; NO_TOKENIZER_OR_PROVIDER_TRANSMISSION" :
      "CALIBRATED_FIRST_PROMPT_TOKENS_ONLY; NO_LIVE_TOKENIZER_OR_PROVIDER_TRANSMISSION",
    materializedRows: 0, newCalls: 0 }
})

const verifyPrefix = (original, mode = "verify", calibration) => Effect.gen(function* () {
  const bounds = mode === "bounds"
  const r = yield* runtime(), source = yield* io(() => realpath(original)), results = []
  const plan = yield* readOriginal(source)
  if (bounds) yield* need(plan.cases.filter(c => c.panel === "primary").length === 24 &&
    plan.cases.filter(c => c.panel === "trigger").length === 6, "Original cohort does not match the frozen 24+6 panels")
  const total = { calls: 0, tokens: 0 }
  const prefixes = {}
  const observations = {}, budgets = { combined: plan.maximumTokens }
  const cases = new Map(plan.cases.map(c => [c.id, c]))
  for (const arm of arms) {
    const prefix = yield* validatePrefix(source, arm, r)
    if (mode === "compare") prefixes[arm] = prefix
    const orphan = yield* io(async () => orphanGroup(prefix))
    const usage = yield* io(async () => {
      const rows = [...prefix.rows]
      if (orphan !== null) {
        if (arm !== "fixed_router" || !plan.cases.some(c => expectedLabel(arm, c) === orphan.label)) {
          throw new Error(`Unexpected archived wire group for ${arm}`)
        }
        rows.push({ label: orphan.label, wireIds: orphan.wires.map(wire => wire.number) })
      }
      const accounted = auditWireUsage(prefix.raw, rows)
      enforceCostBudget(accounted, prefix.plan, arm)
      return accounted
    })
    total.calls += usage.calls
    total.tokens += usage.tokens
    results.push({ arm, rows: prefix.rows.length, wires: usage.calls, tokens: usage.tokens, reads: prefix.reads })
    if (bounds) {
      const operations = prefix.rows.map(row => ({ arm, case_id: row.caseId, label: row.label, operator: row.operator,
        wire_ids: row.wireIds, row_status: "ROW_SAVED" }))
      if (orphan !== null) {
        const recoveredCase = plan.cases.find(c => expectedLabel(arm, c) === orphan.label)
        operations.push({ arm, case_id: recoveredCase.id, label: orphan.label, operator: "direct",
          wire_ids: orphan.wires.map(item => item.number), row_status: "ARCHIVED_WIRE_SCORE_ONLY" })
      }
      yield* need(operations.every(item => cases.has(item.case_id) && item.label === expectedLabel(arm, cases.get(item.case_id)) &&
        item.label.endsWith(`-${item.operator}`)), "Observed row disagrees with its locked case or operator")
      const tokensByWire = new Map(prefix.raw.map(item => [item.number, actualTokens(item.response.response)]))
      const byId = new Map(operations.map(item => [item.case_id, item]))
      const scored = yield* io(() => reassess(source, { operations }))
      observations[arm] = scored.rows.map(row => ({
        caseId: row.caseId, grounded: row.correct, labelCorrect: row.labelCorrect,
        tokens: byId.get(row.caseId).wire_ids.reduce((sum, id) => sum + tokensByWire.get(id), 0),
        source: row.source === "ROW_SAVED" ? "NATIVE_ROW" : "ARCHIVED_WIRE_SCORE_ONLY"
      }))
      yield* need(observations[arm].reduce((sum, row) => sum + row.tokens, 0) === usage.tokens,
        "Assessed rows do not account for the verified arm token total")
      budgets[arm] = prefix.plan.maximumTokens
    }
  }
  yield* io(async () => enforceCostBudget(total, plan, "archived study"))
  if (bounds) {
    const result = yield* io(async () => boundRoutingPrefix(plan.cases, observations, budgets))
    const planSha256 = sha256(yield* io(() => readFile(join(source, "plan.json"))))
    const prefix = { ...result, nativeRows: results.reduce((sum, arm) => sum + arm.rows, 0), observedCalls: total.calls,
      planSha256, newCalls: 0 }
    if (calibration === undefined) return prefix
    yield* need(calibration.planSha256 === planSha256, "Calibrated suffix differs from the original plan")
    const suffix = yield* io(async () => boundRoutingSuffix(plan.cases, observations, budgets, calibration, plan.maxTokens))
    return { ...prefix, conditionalSuffix: suffix,
      calibration: { rowsSha256: calibration.rowsSha256, previewSha256: sha256(canonical(calibration)),
        calibratedWires: calibration.tokenizer.calibratedWires } }
  }
  if (mode === "compare") {
    const result = yield* io(async () => compareObservedReasonedPairs(prefixes.always_reasoned, prefixes.fixed_router))
    return { ...result, observedCalls: total.calls,
      planSha256: sha256(yield* io(() => readFile(join(source, "plan.json")))), newCalls: 0 }
  }
  return { status: "VERIFIED_NATIVE_PREFIX", arms: results }
})

const joinAudit = (original, joined, resume) => Effect.gen(function* () {
  const plan = yield* json(join(joined, "recovery-plan.json")), r = yield* runtime(), originalPlan = yield* readOriginal(original), all = {}
  const sealed = yield* verifyCompletedRoutingContinuation(resume)
  const continuation = sealed.plan
  yield* need(continuation.sourceRoot === joined && continuation.originalSourceRoot === original &&
    continuation.originalPlanSha256 === plan.original_plan_sha256 &&
    canonical(continuation.originalCases) === canonical(originalPlan.cases), "resume plan is not bound to the original cohort and recovery root")
  const total = { calls: 0, tokens: 0 }
  for (const arm of arms) {
    const prefix = yield* validatePrefix(original, arm, r)
    const mapping = continuation.children?.[arm]
    yield* need(mapping && typeof mapping.workRoot === "string" && typeof mapping.storeRoot === "string", `continuation mapping missing for ${arm}`)
    const workRoot = resolve(mapping.workRoot), cloneRoot = resolve(mapping.storeRoot)
    const childBytes = yield* io(() => readFile(join(workRoot, "plan.json")))
    const sourceBytes = yield* io(() => readFile(join(cloneRoot, "plan.json")))
    yield* need(sha256(childBytes) === mapping.resumePlanSha256 && sha256(sourceBytes) === mapping.sourceChildPlanSha256,
      `continuation ${arm} child plan differs from its sealed digest`)
    const p = JSON.parse(childBytes), model = yield* json(join(workRoot, "model.json"))
    const frozen = yield* json(join(cloneRoot, "frozen.json")), rows = sealed.prefix.byArm[arm].rows, recoveredRows = []
    yield* need(p.contract === "hswm-live-routing-resume/v1" && p.originalPlanSha256 === plan.original_plan_sha256, `continuation ${arm} is not bound to original plan`)
    yield* need(cloneRoot === resolve(plan.children[arm].root), `continuation ${arm} clone root differs from prepared recovery store`)
    for (const name of yield* io(() => files(join(joined, arm, "recovered-rows"), /\.json$/))) recoveredRows.push(yield* json(join(joined, arm, "recovered-rows", name)))
    const session = yield* inStore(r, cloneRoot, rt => auditRows(workRoot, p, r, rt, rows, model.id, frozen, new Set()), true)
    const reads = session.reads
    const merged = [...prefix.rows, ...recoveredRows, ...rows]
    const expected = originalPlan.cases.map(c => expectedLabel(arm, c)).sort(), observed = merged.map(row => row.label).sort()
    yield* need(canonical(expected) === canonical(observed), `incomplete or duplicate ${arm} merged rows`)
    const continuationWire = yield* rawWire(workRoot)
    const usage = yield* io(async () => {
      const originalUsage = auditWireUsage(prefix.raw, [...prefix.rows, ...recoveredRows])
      const continuationUsage = auditWireUsage(continuationWire, rows)
      enforceCostBudget(continuationUsage, p, `${arm} continuation`)
      const combined = {
        calls: originalUsage.calls + continuationUsage.calls,
        tokens: originalUsage.tokens + continuationUsage.tokens,
      }
      enforceCostBudget(combined, prefix.plan, arm)
      return combined
    })
    total.calls += usage.calls
    total.tokens += usage.tokens
    const prefixSet = new Set(prefix.rows.map(row => row.label)), recoverySet = new Set(recoveredRows.map(row => row.label))
    const detailed = []
    for (const row of merged) {
      const source = prefixSet.has(row.label) || recoverySet.has(row.label) ? prefix.child : workRoot
      const isContinuation = !prefixSet.has(row.label) && !recoverySet.has(row.label)
      detailed.push({ ...row, ...(yield* rawDetail(source, row, isContinuation && p.providerTiming === providerTimingContract)),
        source_kind: prefixSet.has(row.label) ? "ORIGINAL_PREFIX" : recoverySet.has(row.label) ? "ARCHIVED_RESPONSE_REPLAY" : "CONTINUATION" })
    }
    all[arm] = { prefix_rows: prefix.rows.length, recovered_rows: recoveredRows.length, continuation_rows: rows.length, continuation_native_reads: reads, rows: detailed }
  }
  yield* io(async () => enforceCostBudget(total, originalPlan, "combined study"))
  yield* need(canonical(total) === canonical(sealed.combined), "Joined usage differs from the durable continuation")
  const verifiedAgain = yield* verifyCompletedRoutingContinuation(resume)
  yield* need(verifiedAgain.boundarySha256 === sealed.boundarySha256, "Continuation changed during independent joined audit")
  const pairs = originalPlan.cases.map(c => ({ caseId: c.id, panel: c.panel, baseline: all.always_reasoned.rows.find(row => row.caseId === c.id), routed: all.fixed_router.rows.find(row => row.caseId === c.id) }))
  const summarize = rows => ({ calls: rows.reduce((sum, row) => sum + row.wireIds.length, 0), inputTokens: rows.reduce((sum, row) => sum + row.inputTokens, 0), outputTokens: rows.reduce((sum, row) => sum + row.outputTokens, 0), totalTokens: rows.reduce((sum, row) => sum + row.totalTokens, 0), grounded: rows.filter(row => row.assessment.correct).length, labelCorrect: rows.filter(row => row.assessment.labelCorrect).length, invalid: rows.filter(row => row.status !== "COMPLETE").length, providerElapsedMs: rows.reduce((sum, row) => sum + row.providerElapsedMs, 0) })
  const rowSummary = row => ({ panel: row.panel, operator: row.operator, grounded: row.assessment.correct === true, labelCorrect: row.assessment.labelCorrect === true, invalid: row.status !== "COMPLETE", totalTokens: row.totalTokens, wireCalls: row.wireIds.length, source_kind: row.source_kind })
  const summary = { contract, status: "VERIFIED_JOINED_ROUTING_COST", original_root: original, joined_root: joined, resume_root: resume, original_plan_sha256: plan.original_plan_sha256,
    recovered: plan.recovered, arms: Object.fromEntries(arms.map(arm => [arm, { provenance: all[arm], summary: summarize(all[arm].rows) }])),
    paired: {
      panels: Object.fromEntries(["primary", "trigger"].map(panel => [panel, {
        cases: pairs.filter(pair => pair.panel === panel).length,
        baseline: summarize(pairs.filter(pair => pair.panel === panel).map(pair => pair.baseline)),
        routed: summarize(pairs.filter(pair => pair.panel === panel).map(pair => pair.routed)),
      }])),
      rows: pairs.map(pair => ({ caseId: pair.caseId, baseline: rowSummary(pair.baseline), routed: rowSummary(pair.routed) })),
      baseline_only_grounded: pairs.filter(pair => pair.baseline.assessment.correct && !pair.routed.assessment.correct).map(pair => pair.caseId),
      routed_only_grounded: pairs.filter(pair => !pair.baseline.assessment.correct && pair.routed.assessment.correct).map(pair => pair.caseId),
    },
    totalCalls: total.calls, totalTokens: total.tokens, continuationBoundarySha256: sealed.boundarySha256,
    inference: "JOINED_PREFIX_AND_CONTINUATION_AUDIT; ARCHIVED_REPLAY_HAS_NO_NEW_PROVIDER_OR_END_TO_END_TIME" }
  return summary
})

const joinedTreatments = (original, joined, resume) => Effect.gen(function* () {
  const audit = yield* joinAudit(original, joined, resume)
  const originalPlan = yield* json(join(original, "plan.json"))
  const resumePlan = yield* json(join(resume, "resume-plan.json"))
  const r = yield* runtime(), contexts = [], byArm = {}
  for (const arm of arms) {
    byArm[arm] = new Map()
    const originalStore = physicalChild(original, arm)
    const continuation = resumePlan.children[arm]
    for (const [sources, workRoot, storeRoot] of [
      [["ORIGINAL_PREFIX", "ARCHIVED_RESPONSE_REPLAY"], originalStore, originalStore],
      [["CONTINUATION"], continuation.workRoot, continuation.storeRoot]
    ]) {
      const plan = yield* json(join(workRoot, "plan.json")), model = (yield* json(join(workRoot, "model.json"))).id
      const wires = new Map((yield* rawWire(workRoot)).map(wire => [wire.number, wire]))
      const treatments = []
      for (const row of audit.arms[arm].provenance.rows.filter(row => sources.includes(row.source_kind))) {
        const c = originalPlan.cases.find(item => item.id === row.caseId)
        const treatment = { c, row, wires: row.wireIds.map(id => wires.get(id)) }
        yield* need(!!c && treatment.wires.every(Boolean), "Audited treatment does not bind its case and wire")
        treatments.push(treatment)
        byArm[arm].set(row.caseId, treatment)
      }
      contexts.push({ workRoot, storeRoot, plan, model, treatments })
    }
  }
  return { audit, originalPlan, r, contexts, pairs: originalPlan.cases.map(c => arms.map(arm => byArm[arm].get(c.id))) }
})

const completePair = pair => pair.every(item => item && item.row.status === "COMPLETE" && item.wires.length === 2)
const firstRequestEqual = ([left, right]) => left.wires[0].requestBody.equals(right.wires[0].requestBody)
const switchedJudgments = pairs => pairs.filter(pair => completePair(pair) && pair[0].row.operator === "reasoned" && pair[1].row.operator === "direct")

const captureJudgmentMatrix = (r, contexts, pairs, capture) => Effect.gen(function* () {
  const membership = new Map(pairs.flatMap(pair => pair.map(item => [item, pair])))
  const observations = new Map(), judged = new Map()
  for (const context of contexts) {
    const local = context.treatments.filter(item => membership.has(item))
    if (!local.length) continue
    const archived = yield* inStore(r, context.storeRoot, rt => Effect.forEach(local,
      item => readRecordedAnalysisEvidence(rt, context.storeRoot, item.row.operator, item.wires)), true)
    yield* need(archived.reads.nativeSubmissions === 0, "Archive read submitted native state")
    local.forEach((item, index) => observations.set(item, archived.result[index]))
  }
  for (const context of contexts) {
    const local = context.treatments.filter(item => membership.has(item))
    if (!local.length) continue
    const requests = yield* inStore(r, context.storeRoot, rt => Effect.forEach(local, item =>
      Effect.forEach(membership.get(item), donor => Effect.gen(function* () {
        const observation = observations.get(donor)
        const captured = yield* capture(r, rt, item.c, item.row.operator, context.plan, context.model, observation)
        yield* io(async () => checkJudgmentRequest(captured, item.c, item.row.operator, context.plan, context.model,
          { text: observation.trace.uncertainty, traceSha256: observation.trace.traceContent.sha256 }))
        yield* need(donor !== item || item.wires[1].requestBody.equals(Buffer.from(captured.body)),
          "A treatment does not reproduce its own archived judgment request")
        return Buffer.from(captured.body)
      }))), true)
    yield* need(requests.reads.nativeSubmissions === 0, "Fixed-analysis replay submitted native state")
    local.forEach((item, index) => judged.set(item, requests.result[index]))
  }
  return { observations, judged }
})

const compareSharedAnalysis = (original, joined, resume) => Effect.gen(function* () {
  const { audit, originalPlan, r, contexts, pairs: observed } = yield* joinedTreatments(original, joined, resume)
  const pairs = [], skipped = { incompleteTreatment: 0, changedOperator: 0, differentFirstRequest: 0 }
  let changedOperatorWithDifferentFirstRequest = 0
  for (const pair of observed) {
    if (!completePair(pair)) {
      skipped.incompleteTreatment++
      continue
    }
    const sameFirst = firstRequestEqual(pair)
    yield* need(pair[0].row.operator === "reasoned", "Baseline did not use its registered reasoned operator")
    if (pair[1].row.operator !== "reasoned") {
      skipped.changedOperator++
      if (!sameFirst) changedOperatorWithDifferentFirstRequest++
      continue
    }
    if (!sameFirst) {
      skipped.differentFirstRequest++
      continue
    }
    pairs.push(pair)
  }
  yield* need(pairs.length > 0, "No verified matching first requests for an analysis comparison")
  const { observations, judged } = yield* captureJudgmentMatrix(r, contexts, pairs, captureJudgmentWithRecordedAnalysis)
  const matches = pairs.map(([left, right]) => ({
    matchedFirstRequestSha256: sha256(left.wires[0].requestBody),
    originalAnalysesEqual: observations.get(left).trace.uncertainty === observations.get(right).trace.uncertainty,
    originalJudgmentsEqual: left.wires[1].requestBody.equals(right.wires[1].requestBody),
    judgmentWithBaselineAnalysisEqual: judged.get(left)[0].equals(judged.get(right)[0]),
    judgmentWithRoutedAnalysisEqual: judged.get(left)[1].equals(judged.get(right)[1]),
    groundedDisagreement: left.row.assessment.correct !== right.row.assessment.correct
  }))
  return { status: "SHARED_OBSERVED_ANALYSIS_JUDGMENT_PREVIEWED", originalPlanSha256: audit.original_plan_sha256,
    verifiedContinuationBoundarySha256: audit.continuationBoundarySha256, originalPairs: originalPlan.cases.length,
    auditedProviderCalls: audit.totalCalls, auditedProviderTokens: audit.totalTokens,
    matchedPairs: pairs.length, skipped, changedOperatorWithDifferentFirstRequest,
    exactOwnJudgmentRequests: pairs.length * 2, capturedJudgmentRequests: pairs.length * 4,
    equalUnderBothAnalyses: matches.filter(row => row.judgmentWithBaselineAnalysisEqual && row.judgmentWithRoutedAnalysisEqual).length,
    originalAnalysesDiffered: matches.filter(row => !row.originalAnalysesEqual).length, matches,
    nativeSubmissions: 0, newCalls: 0, inference: "EXACT_FIRST_REQUEST_MATCH; HELD_OBSERVATION_TO_FINAL_REQUEST_ONLY" }
})

const changedRequestFields = (left, right) => [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()
  .filter(key => canonical(left[key]) !== canonical(right[key]))
const nativePayloadLine = request => request.messages[0].content.split("\n")[1]

const calibrateJoinedTokenizer = (contexts, tokenize, expectedCalls) => Effect.gen(function* () {
  let matchedWires = 0, historicalContextLimit = Infinity
  for (const { workRoot, treatments } of contexts) for (const item of treatments) for (const wire of item.wires) {
    const recorded = yield* json(join(workRoot, "wire", `${wire.number}-tokens.json`))
    const limit = yield* io(async () => verifyObservedPromptTokens(tokenize, wire.request, recorded, wire.response.response.usage.prompt_tokens))
    matchedWires++
    historicalContextLimit = Math.min(historicalContextLimit, limit)
  }
  yield* need(matchedWires === expectedCalls && matchedWires > 0, "Tokenizer calibration does not cover the complete measured audit")
  return { identity: tokenizerIdentity, matchedWires, historicalContextLimit }
})

const compareHeldJudgments = (original, joined, resume, tokenizerDirectory) => Effect.gen(function* () {
  const { audit, originalPlan, r, contexts, pairs: observed } = yield* joinedTreatments(original, joined, resume)
  const switched = switchedJudgments(observed)
  yield* need(switched.length > 0, "No complete observed switches")
  const tokenize = tokenizerDirectory === undefined ? null : yield* io(() => loadRoutingTokenizer(tokenizerDirectory))
  const calibration = tokenize === null ? null : yield* calibrateJoinedTokenizer(contexts, tokenize, audit.totalCalls)
  const { observations, judged } = yield* captureJudgmentMatrix(r, contexts, switched, captureJudgmentWithHeldAnalysis)
  const count = request => ({ inputTokens: tokenize(request).length, outputCap: request.max_tokens })
  const comparisons = switched.map(([reasoned, direct]) => ({
    panel: reasoned.c.panel,
    originalFirstRequestsEqual: firstRequestEqual([reasoned, direct]),
    originalFirstChangedFields: changedRequestFields(reasoned.wires[0].request, direct.wires[0].request),
    originalFirstNativePayloadEqual: nativePayloadLine(reasoned.wires[0].request) === nativePayloadLine(direct.wires[0].request),
    held: [reasoned, direct].map((donor, index) => {
      const baseline = judged.get(reasoned)[index], routed = judged.get(direct)[index]
      const left = JSON.parse(baseline), right = JSON.parse(routed)
      const changedFields = changedRequestFields(left, right)
      return { fromOperator: donor.row.operator, analysisTraceSha256: observations.get(donor).trace.traceContent.sha256,
        reasonedRequestSha256: sha256(baseline), directRequestSha256: sha256(routed),
        reasonedRequestBytes: baseline.byteLength, directRequestBytes: routed.byteLength, changedFields,
        ...(calibration === null ? {} : { tokenBudget: sharedAnalysisTokenBudget({
          inputTokens: donor.wires[0].response.response.usage.prompt_tokens, outputCap: donor.wires[0].request.max_tokens
        }, count(left), count(right), calibration.historicalContextLimit) }) }
    })
  }))
  return { status: "HELD_ANALYSIS_OPERATOR_JUDGMENTS_PREVIEWED", originalPlanSha256: audit.original_plan_sha256,
    verifiedContinuationBoundarySha256: audit.continuationBoundarySha256, originalPairs: originalPlan.cases.length,
    switchedPairs: switched.length, switchedWithDifferentFirstRequests: comparisons.filter(row => !row.originalFirstRequestsEqual).length,
    switchedWithEqualFirstNativePayload: comparisons.filter(row => row.originalFirstNativePayloadEqual).length,
    auditedProviderCalls: audit.totalCalls, exactOwnJudgmentRequests: switched.length * 2, capturedJudgmentRequests: switched.length * 4,
    ...(calibration === null ? {} : { tokenizerCalibration: calibration }),
    comparisons, nativeSubmissions: 0, newCalls: 0, inference: "FINAL_STAGE_ONLY; SHARED_OBSERVED_ANALYSIS; NO_NEW_MODEL_OUTPUT" }
})

const verifySharedJudgmentRefusals = (run, model, budget) => Effect.gen(function* () {
  const invalid = rehearsalResponse(model, "OUTSIDE_OPTIONS", "scripted invalid response")
  const badAnalysis = yield* run([[0, invalid]])
  yield* need(Either.isRight(badAnalysis.result) && badAnalysis.result.right.status === "INVALID_ANALYSIS" &&
    badAnalysis.attempts === 1 && badAnalysis.responses === 1 && badAnalysis.result.right.judgments.length === 0,
  "Observed invalid analysis dispatched a judgment")
  const badJudgment = yield* run([[1, invalid]])
  const judgments = Either.isRight(badJudgment.result) ? badJudgment.result.right.judgments : []
  yield* need(badJudgment.attempts === 3 && badJudgment.responses === 3 && judgments.length === 2 &&
    judgments[0].status === "INVALID_OUTPUT" && judgments[1].stage.result !== null,
  "Observed invalid judgment did not preserve both outcomes")
  const uncertain = yield* run([[1, new Error("fixture outcome unknown after handoff")]])
  yield* need(Either.isLeft(uncertain.result) && uncertain.stopped === "FIXTURE_TRANSPORT_UNKNOWN" &&
    uncertain.attempts === 2 && uncertain.responses === 1, "Unknown transport continued or retried")
  const capped = yield* run([], budget - 1)
  yield* need(Either.isLeft(capped.result) && capped.stopped === "BUDGET_REFUSED" &&
    capped.attempts === 3 && capped.responses === 2 && capped.reservedTokens < budget,
  "Insufficient reservation did not stop before the final fixture response")
  return { observedInvalidAnalysisStopped: true, observedInvalidJudgmentRetained: true,
    unknownTransportStoppedWithoutRetry: true, shortReservationRefused: true }
})

const rehearseSharedJudgments = (original, joined, resume, tokenizerDirectory, journalRun) => Effect.gen(function* () {
  const { audit, r, contexts, pairs } = yield* joinedTreatments(original, joined, resume)
  const switched = switchedJudgments(pairs)
  yield* need(switched.length > 0, "No complete observed switches")
  const tokenize = yield* io(() => loadRoutingTokenizer(tokenizerDirectory))
  const calibration = yield* calibrateJoinedTokenizer(contexts, tokenize, audit.totalCalls)
  const { observations, judged } = yield* captureJudgmentMatrix(r, contexts, switched, captureJudgmentWithHeldAnalysis)
  const plans = new Map(switched.flatMap((pair, index) => {
    const order = index % 2 === 0 ? ["reasoned", "direct"] : ["direct", "reasoned"]
    return pair.map(item => [item, { pair, order, caseNumber: index + 1 }])
  }))
  const count = body => {
    const request = JSON.parse(body)
    return { inputTokens: tokenize(request).length, outputCap: request.max_tokens }
  }
  if (journalRun) {
    const { directory, phase } = journalRun
    if (phase === "prefix") yield* io(() => mkdir(directory, { mode: 0o700 }))
    else {
      const directoryInfo = yield* io(() => lstat(directory))
      yield* need(directoryInfo.isDirectory(), "Rehearsal ledger root must be a plain directory")
    }
  }
  const completed = []
  let refusals
  for (const context of contexts) {
    const local = context.treatments.filter(item => plans.has(item))
    if (!local.length) continue
    const session = yield* inStore(r, context.storeRoot, rt => Effect.forEach(local, item => Effect.gen(function* () {
      const { pair, order, caseNumber } = plans.get(item)
      const index = pair.indexOf(item), recorded = observations.get(item)
      const reasoned = judged.get(pair[0])[index], direct = judged.get(pair[1])[index]
      const forecast = sharedAnalysisTokenBudget(count(recorded.firstWire.requestBody), count(reasoned), count(direct), calibration.historicalContextLimit)
      yield* need(forecast.withinHistoricalContextLimit, "Prepared shared analysis exceeds its historical context limit")
      const reserve = forecast.reservedTokens
      const plan = { ...context.plan, evaluator: judgmentProtocol.evaluator }
      const spec = { recorded, order, analysisPresentation: item.row.operator === "reasoned" ? "source_judgment_tail" : context.plan.presentation,
        judgmentBodies: order.map(op => op === "reasoned" ? reasoned : direct), tokenize,
        contextLimit: calibration.historicalContextLimit, reservationLimit: reserve }
      if (journalRun) {
        const durable = yield* rehearseDurableSharedJudgmentFlow(r, rt, item.c, plan, context.model, {
          ...spec, phase: journalRun.phase, directory: join(journalRun.directory, `${caseNumber}-${item.row.operator}`),
          originalPlanSha256: audit.original_plan_sha256, continuationBoundarySha256: audit.continuationBoundarySha256
        })
        return { caseId: item.c.id, analysisFrom: item.row.operator, order, reservedTokens: reserve, ...durable }
      }
      const run = (overrides = [], reservationLimit = reserve, selectedPlan = plan) => rehearseSharedJudgmentFlow(r, rt, item.c, selectedPlan,
        context.model, { ...spec, reservationLimit, overrides })
      const rehearsal = yield* run()
      if (Either.isLeft(rehearsal.result)) {
        const error = rehearsal.result.left
        const detail = error.detail ?? error.message ?? String(error)
        return yield* Effect.fail(new Error(`Shared-analysis stage after ${rehearsal.attempts} transport attempts: ${rehearsal.stopped ?? error.code ?? "native stage"}: ${detail}`))
      }
      const record = rehearsal.result.right
      yield* need(record.status === "JUDGMENTS_RECORDED" && rehearsal.attempts === 3 && rehearsal.responses === 3 &&
        rehearsal.reservedTokens === reserve && canonical(record.judgments.map(row => row.operator)) === canonical(order) &&
        record.analysis.traceSha256 === recorded.trace.traceContent.sha256 && record.judgments.every(row => row.stage.result !== null &&
          JSON.parse(row.stage.event).analysis.traceSha256 === record.analysis.traceSha256), "Shared-analysis run differs from its verified plan")
      if (item === switched[0][0]) {
        const unbound = yield* run([], reserve, { ...plan, evaluator: undefined })
        yield* need(Either.isLeft(unbound.result) && unbound.attempts === 0 && unbound.responses === 0,
          "Missing evaluator reached the transport boundary")
        refusals = { missingEvaluatorRefusedBeforeTransport: true, ...(yield* verifySharedJudgmentRefusals(run, context.model, reserve)) }
      }
      return { analysisFrom: item.row.operator, order, calls: rehearsal.attempts, reservedTokens: reserve }
    })), true)
    yield* need(session.reads.nativeSubmissions === 0, "Shared judgment rehearsal submitted native state")
    completed.push(...session.result)
  }
  yield* need(completed.length === switched.length * 2, "Incomplete paired rehearsal")
  const alternatives = Object.fromEntries(["reasoned", "direct"].map(operator => {
    const records = completed.filter(record => record.analysisFrom === operator)
    return [operator, { cases: records.length, rehearsedCalls: records.reduce((sum, record) => sum + record.calls, 0),
      reservedTokens: records.reduce((sum, record) => sum + record.reservedTokens, 0) }]
  }))
  if (journalRun) {
    const sum = counter => completed.reduce((total, record) => total + record[counter], 0)
    return { status: journalRun.phase === "prefix" ? "DURABLE_SHARED_JUDGMENT_PREFIXES_RECORDED" : "DURABLE_SHARED_JUDGMENTS_REHEARSED",
      processId: process.pid, originalPlanSha256: audit.original_plan_sha256,
      verifiedContinuationBoundarySha256: audit.continuationBoundarySha256, tokenizerCalibration: calibration,
      switchedCases: switched.length, rehearsalSequences: completed.length, alternatives, replayed: sum("replayed"),
      fixtureDispatches: sum("dispatched"), records: completed, nativeSubmissions: 0, newCalls: 0,
      inference: "ARCHIVED_ANALYSIS; SCRIPTED_JUDGMENT_OUTPUTS_AND_USAGE; NO_EFFECTIVENESS_CLAIM" }
  }
  yield* need(!!refusals, "Incomplete refusal audit")
  return { status: "SHARED_ANALYSIS_JUDGMENTS_REHEARSED", originalPlanSha256: audit.original_plan_sha256,
    verifiedContinuationBoundarySha256: audit.continuationBoundarySha256, tokenizerCalibration: calibration,
    switchedCases: switched.length, rehearsalSequences: completed.length, alternatives,
    judgmentOrderCounts: { reasonedFirst: completed.filter(row => row.order[0] === "reasoned").length,
      directFirst: completed.filter(row => row.order[0] === "direct").length }, refusals,
    nativeSubmissions: 0, newCalls: 0, inference: "RECORDED_SHARED_ANALYSIS; SCRIPTED_JUDGMENT_OUTPUTS; NO_EFFECTIVENESS_CLAIM" }
})

const main = () => Effect.gen(function* () {
  const [command, first, second, third, flag, ...extra] = process.argv.slice(2)
  if (command === "prepare") return yield* prepare(resolve(first ?? ""), resolve(second ?? ""))
  if (command === "recover") return yield* recover(resolve(first ?? ""))
  if (command === "rehearse-recovery") return yield* rehearseRecovery(resolve(first ?? ""))
  if (command === "rehearse-reasoned-recovery") return yield* rehearseRecovery(resolve(first ?? ""), "reasoned")
  if (command === "preview-suffix") return yield* previewSuffix(resolve(first ?? ""))
  if (command === "rehearse-suffix") return yield* previewSuffix(resolve(first ?? ""), undefined, true)
  if (command === "tokenize-suffix" && second) return yield* previewSuffix(resolve(first ?? ""), resolve(second))
  if (command === "verify-prefix") return yield* verifyPrefix(resolve(first ?? ""))
  if (command === "bound-prefix") return yield* verifyPrefix(resolve(first ?? ""), "bounds")
  if (command === "bound-suffix" && first && second && !third) {
    const original = resolve(first)
    const calibration = yield* previewSuffix(original, resolve(second))
    return yield* verifyPrefix(original, "bounds", calibration)
  }
  if (command === "compare-prefix") return yield* verifyPrefix(resolve(first ?? ""), "compare")
  if (command === "compare-shared-analysis" && first && second && third && !flag)
    return yield* compareSharedAnalysis(resolve(first), resolve(second), resolve(third))
  if (command === "bound-observable-subrules" && first && second && third && !flag) {
    const original = resolve(first)
    const verified = yield* joinAudit(original, resolve(second), resolve(third))
    const planBytes = yield* io(() => readFile(join(original, "plan.json")))
    yield* need(sha256(planBytes) === verified.original_plan_sha256, "Original question manifest changed after the joined audit")
    const plan = JSON.parse(planBytes)
    const result = yield* Effect.try({ try: () => observedRoutingSubruleEnvelope(plan.cases, verified.paired.rows), catch: error => error })
    return { ...result, originalPlanSha256: verified.original_plan_sha256,
      continuationBoundarySha256: verified.continuationBoundarySha256,
      auditedCalls: verified.totalCalls, auditedTokens: verified.totalTokens, newProviderCalls: 0 }
  }
  if (command === "compare-held-judgments" && first && second && third && extra.length === 0)
    return yield* compareHeldJudgments(resolve(first), resolve(second), resolve(third), flag === undefined ? undefined : resolve(flag))
  if (command === "rehearse-shared-judgments" && first && second && third && flag && extra.length === 0)
    return yield* rehearseSharedJudgments(resolve(first), resolve(second), resolve(third), resolve(flag))
  if (command === "rehearse-durable-shared-judgments" && first && second && third && flag &&
    extra.length === 2 && ["prefix", "resume"].includes(extra[1]))
    return yield* rehearseSharedJudgments(resolve(first), resolve(second), resolve(third), resolve(flag),
      { directory: resolve(extra[0]), phase: extra[1] })
  if (command === "join") {
    const summary = yield* joinAudit(resolve(first ?? ""), resolve(second ?? ""), resolve(third ?? ""))
    if (flag === "--write") yield* write(join(resolve(second ?? ""), "joined-audit-summary.json"), summary)
    return summary
  }
  return yield* Effect.fail(new Error("usage: prepare NEW_MANAGED_ROOT ORIGINAL_ROOT | recover CONTINUATION_ROOT | rehearse-recovery ORIGINAL_ROOT | rehearse-reasoned-recovery ORIGINAL_ROOT | preview-suffix ORIGINAL_ROOT | rehearse-suffix ORIGINAL_ROOT | tokenize-suffix ORIGINAL_ROOT TOKENIZER_DIRECTORY | verify-prefix ORIGINAL_ROOT | bound-prefix ORIGINAL_ROOT | bound-suffix ORIGINAL_ROOT TOKENIZER_DIRECTORY | compare-prefix ORIGINAL_ROOT | compare-shared-analysis ORIGINAL_ROOT JOINED_ROOT RESUME_ROOT | bound-observable-subrules ORIGINAL_ROOT JOINED_ROOT RESUME_ROOT | compare-held-judgments ORIGINAL_ROOT JOINED_ROOT RESUME_ROOT [TOKENIZER_DIRECTORY] | rehearse-shared-judgments ORIGINAL_ROOT JOINED_ROOT RESUME_ROOT TOKENIZER_DIRECTORY | rehearse-durable-shared-judgments ORIGINAL_ROOT JOINED_ROOT RESUME_ROOT TOKENIZER_DIRECTORY LEDGER_ROOT prefix|resume | join OLD_ORIGINAL JOINED_ROOT RESUME_ROOT [--write]"))
})

if (import.meta.url === self) {
  const result = await Effect.runPromise(Effect.either(main()))
  console.log(JSON.stringify(Either.isLeft(result) ? { status: "FAILED", error: String(result.left) } : result.right))
  if (Either.isLeft(result)) process.exitCode = 1
}
