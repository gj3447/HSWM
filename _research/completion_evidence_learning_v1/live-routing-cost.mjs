#!/usr/bin/env node
/**
 * Live, paired cost measurement for the exposed short-judgment cohort.
 *
 * This is a frozen-W AUDIT study.  It compares one live `reasoned` call path
 * per case with a live pre-execution selector that chooses `direct` or
 * `reasoned` before either program is run.  Both arms have independent native
 * stores and never reuse model output.  It does not open a holdout or claim
 * E1 learning efficacy.
 */
import { readFile, writeFile, mkdir, readdir, realpath } from "node:fs/promises"
import { resolve, join, dirname, basename } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { io, need, json, save, boundedJson, ledger, verifyNativeStorage } from "./run.mjs"
import { pinsFor } from "./judgment-run.mjs"
import { runRows, auditRows } from "./quality-run.mjs"
import { runtime, seedQuality, inStore, stateHash } from "./quality-native.mjs"
import { sha256, canonical } from "./domain.mts"
import { loadLiveRoutingCases } from "./live-routing-cases.mjs"

const self = fileURLToPath(import.meta.url)
const protocolDocument = resolve("_research/completion_evidence_learning_v1/live-routing-cost-protocol.md")
const arms = ["always_reasoned", "fixed_router"]
const parentSummarySha256 = "7d30ee78c25948e22f2c4c8ffd023d814fd1baaf65b0e9218ac9164e46e37921"
const parentPlanSha256 = "e72f1cada2ed5e903f24f57f11d2031cfc15c831cecfa72f6fa5a32eda88d052"
const selectedCaseIdsSha256 = "0c3b19266285be33283e50abc9ed9aff5d4b1c97f81aefcbd4e495c7c28f14d5"
const markers = /\b(?:no|not|never|without|less|more|than|higher|lower|increase(?:d)?|decrease(?:d)?)\b/i

export const protocol = {
  contract: "hswm-live-routing-cost/v1",
  transport: "http://127.0.0.1:18801/v1",
  presentation: "execution_tail",
  maxTokens: 384,
  sampling: { temperature: 0.7, top_p: 0.8, seed: 20261121 },
  parentSummarySha256,
  maximumCalls: 120,
  maximumTokens: 480000,
  maximumWallMs: 7200000,
  routeRule: "direct iff the case question has at most 8 alphabetic words, no ASCII digit, and no English comparison-or-negation marker from the fixed v1 list",
  inference: "EXPOSED_DEVELOPMENT_COHORT_LIVE_PAIRED_AUDIT_ONE_MODEL_ONE_SEED; NOT_A_HOLDOUT, NOT_W_LEARNING, NOT_E1_EFFICACY, NOT_POPULATION_EVIDENCE"
}

const words = text => (text.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) ?? []).length
export const route = question => {
  const started = performance.now()
  const wordCount = words(question), hasDigit = /\d/.test(question), hasMarker = markers.test(question)
  const selectedOperator = wordCount <= 8 && !hasDigit && !hasMarker ? "direct" : "reasoned"
  return { selectedOperator, eligible: selectedOperator === "direct", wordCount, hasDigit, hasMarker, elapsedMs: performance.now() - started }
}

const childName = arm => arm
const maxCallsFor = _arm => 60
const maxTokensFor = arm => 240000
const labelFor = (c, op) => `${c.id}-${op}`
const schedule = cases => {
  const positionByPanel = new Map()
  return cases.flatMap(c => {
    if (!["primary", "trigger"].includes(c.panel)) throw new Error(`Missing fixed panel for ${c.id}`)
    const position = positionByPanel.get(c.panel) ?? 0
    positionByPanel.set(c.panel, position + 1)
    const order = position % 2 === 0 ? arms : [...arms].reverse()
    return order.map(arm => ({ arm, c, pairPosition: position, pairOrder: order }))
  })
}

const prepare = (root, dataRoot, parentInput) => Effect.gen(function* () {
  yield* need(!!process.env.STORAGE_ARTIFACT_DIR && (yield* io(() => realpath(dirname(root)))) === (yield* io(() => realpath(process.env.STORAGE_ARTIFACT_DIR))), "New managed artifact child required")
  const parent = yield* io(() => realpath(parentInput)), parentPlan = yield* json(join(parent, "plan.json"))
  yield* need(sha256(yield* io(() => readFile(join(parent, "summary.json"))) ) === parentSummarySha256, "Archived parent summary differs from the pinned exposed cohort")
  yield* need(parentPlan.transport === protocol.transport && parentPlan.presentation === protocol.presentation && parentPlan.maxTokens === protocol.maxTokens, "Parent execution contract differs")
  const selected = yield* io(() => loadLiveRoutingCases(dataRoot)), cases = selected.cases
  yield* need(cases.length <= 30 && new Set(cases.map(c => c.documentId)).size === cases.length, "Selected cases must be a bounded one-document-per-case subset")
  const panelCounts = Object.values(selected.panelById).reduce((counts, panel) => ({ ...counts, [panel]: (counts[panel] ?? 0) + 1 }), {})
  yield* need(cases.length === 30 && panelCounts.primary === 24 && panelCounts.trigger === 6 && selected.selectedCaseIdsSha256 === selectedCaseIdsSha256, "Fixed 24 primary plus 6 trigger panel selection differs")
  const selectedDirectByPanel = Object.fromEntries(["primary", "trigger"].map(panel => [panel, cases.filter(c => c.panel === panel && route(c.question).selectedOperator === "direct").length]))
  yield* need(selectedDirectByPanel.primary === 1 && selectedDirectByPanel.trigger === 6, "Fixed router trigger balance differs")
  // `direct` and `reasoned` both retain their two native stages.  The cost
  // question concerns the program's live token and time consumption, never a
  // discounted call-count proxy.
  const calls = cases.length * 4
  yield* need(calls <= protocol.maximumCalls, "Fixed schedule exceeds the total call cap")
  yield* io(() => mkdir(root, { mode: 0o700 })); yield* io(() => mkdir(join(root, "implementation"), { mode: 0o700 }))
  yield* save(join(root, "cases-source.json"), { contract: selected.contract, sourceLockSha256: selected.sourceLockSha256, selection: selected.selection,
    limitations: selected.limitations, excludedCanonicalGroups: selected.excludedCanonicalGroups, panelById: selected.panelById, cases })
  yield* save(join(root, "transmitted-cases.json"), { contract: selected.contract, sourceLockSha256: selected.sourceLockSha256, cases: selected.transmittedCases })
  const pins = yield* io(() => pinsFor([self, protocolDocument, resolve("_research/completion_evidence_learning_v1/quality-run.mjs"), resolve("_research/completion_evidence_learning_v1/quality-native.mjs")]))
  for (const pin of pins) yield* io(async () => { try { await writeFile(join(root, "implementation", pin.sha256), await readFile(pin.path), { flag: "wx", mode: 0o600 }) } catch (error) { if (error.code !== "EEXIST") throw error } })
  const expiresAt = new Date(Date.now() + protocol.maximumWallMs).toISOString(), children = {}
  for (const arm of arms) {
    const child = join(root, childName(arm)); yield* io(() => mkdir(child, { mode: 0o700 }))
    for (const dir of ["stores", "rows", "wire"]) yield* io(() => mkdir(join(child, dir), { mode: 0o700 }))
    const childPlan = { contract: protocol.contract, arm, root: child, parentRoot: root, transport: protocol.transport, presentation: protocol.presentation, maxTokens: protocol.maxTokens,
      shortEvaluator: "SCIFACT_REFERENCE_AND_SHORT_CODE/v1", sampling: protocol.sampling, maximumCalls: maxCallsFor(arm), maximumTokens: maxTokensFor(arm), cases, programs: parentPlan.programs, pins, expiresAt }
    yield* save(join(child, "plan.json"), childPlan)
    children[arm] = { root: child, planSha256: sha256(yield* io(() => readFile(join(child, "plan.json")))), maximumCalls: childPlan.maximumCalls, maximumTokens: childPlan.maximumTokens }
  }
  yield* save(join(root, "plan.json"), { ...protocol, root, parent, createdAt: new Date().toISOString(), expiresAt, cases, selection: selected.selection,
    children, plannedCalls: calls, programsSha256: sha256(canonical(parentPlan.programs)), parentPlanSha256, pins, caseSourceLockSha256: selected.sourceLockSha256, selectedDirectByPanel,
    caseSelection: selected.selection, caseLimitations: selected.limitations, excludedCanonicalGroups: selected.excludedCanonicalGroups,
    transmittedCases: selected.transmittedCases, schemaAuthority: "ISOLATED_NATIVE_COST_AUDIT_NOT_PRODUCTION" })
  yield* save(join(root, "access.json"), { revoked: false, expiresAt, planSha256: sha256(yield* io(() => readFile(join(root, "plan.json")))),
    approvalBasis: "CURRENT_USER_REQUEST_MEASURE_COST_REDUCTION_2026-11-21", recipient: "designated gj3447 HSWM maintainer", visibility: "LOCAL_ONLY",
    purpose: "Live paired comparison of always-reasoned against a fixed pre-execution selector on an exposed cohort, with frozen W and independently seeded native stores",
    mappings: [{ resource: "urn:hswm:live-routing-cost:v1", workspace: "selected-hswm-project", representation: root, capability: "ISOLATED_NATIVE_AUDIT_AND_ARTIFACTS" },
      { resource: "urn:scifact:public-train-live-cost:v1", workspace: "selected-public-dataset", representation: join(root, "transmitted-cases.json"), capability: "PINNED_READ_ONLY" },
      { resource: "urn:hswm:short-judgment:v2", workspace: "selected-hswm-project", representation: parent, capability: "PINNED_READ_ONLY" },
      { resource: "urn:hswm:existing-model", workspace: "existing-loopback", representation: protocol.transport, capability: "ONE_MODELS_GET_AND_AT_MOST_120_BOUNDED_TOKENIZE_COMPLETIONS" }],
    transmitted: ["complete public abstract and current claim", "fixed authored programs", "native source/program identities"],
    excluded: ["gold labels and rationales", "holdout cases", "private paths", "credentials"], revocation: "Set revoked:true; each provider call rechecks scope. No automatic retry or renewal." })
  return { status: "PREPARED", cases: cases.length, plannedCalls: calls, maximumCalls: protocol.maximumCalls, maximumTokens: protocol.maximumTokens, selectedDirectByPanel }
})

const scope = root => Effect.gen(function* () {
  const p = yield* json(join(root, "plan.json")), access = yield* json(join(root, "access.json"))
  yield* need(p.root === root && access.revoked === false && access.expiresAt === p.expiresAt && Date.now() < Date.parse(p.expiresAt) && access.planSha256 === sha256(yield* io(() => readFile(join(root, "plan.json")))), "NOT_READY: changed, expired, or revoked scope")
  yield* need(sha256(yield* io(() => readFile(join(p.parent, "plan.json")))) === p.parentPlanSha256, "NOT_READY: archived parent plan differs")
  yield* need(p.plannedCalls <= p.maximumCalls && p.children.always_reasoned.maximumCalls + p.children.fixed_router.maximumCalls <= p.maximumCalls && p.children.always_reasoned.maximumTokens + p.children.fixed_router.maximumTokens <= p.maximumTokens, "Changed budget")
  for (const pin of p.pins) yield* need(sha256(yield* io(() => readFile(pin.path))) === pin.sha256, `NOT_READY: changed implementation ${pin.path}`)
  return p
})
const childScope = root => Effect.gen(function* () {
  const parent = dirname(root), p = yield* json(join(root, "plan.json")), whole = yield* scope(parent)
  yield* need(p.root === root && p.parentRoot === parent && whole.children[p.arm]?.root === root && whole.children[p.arm].planSha256 === sha256(yield* io(() => readFile(join(root, "plan.json"))) ) && canonical(p.sampling) === canonical(protocol.sampling) && p.maximumCalls === maxCallsFor(p.arm) && p.maximumTokens === maxTokensFor(p.arm), "NOT_READY: child plan changed")
  return p
})

const initialize = root => Effect.gen(function* () {
  const whole = yield* scope(root), r = yield* runtime()
  for (const arm of arms) yield* childScope(whole.children[arm].root)
  yield* save(join(root, "initialize-started.json"), { at: new Date().toISOString() })
  const models = yield* io(async () => { const response = await fetch(protocol.transport + "/models", { signal: AbortSignal.timeout(10000) }); if (!response.ok) throw new Error(`NOT_READY_MODELS_${response.status}`); return boundedJson(response) })
  const archivedModel = (yield* json(join(whole.parent, "model.json"))).id
  yield* need(models.data?.length === 1 && models.data[0].id === archivedModel, "NOT_READY: registered model differs from parent cohort")
  for (const arm of arms) {
    const child = whole.children[arm].root, p = yield* childScope(child)
    yield* save(join(child, "model.json"), { id: models.data[0].id, registration: models, checkpoint: "PROVIDER_DECLARATION_NOT_WEIGHT_ATTESTATION" })
    yield* verifyNativeStorage(child, r.NodePosixFileSystem)
    const initialized = yield* inStore(r, child, runtime => Effect.gen(function* () {
      yield* seedQuality(r, runtime, p.cases, p.programs, { source: "EXPOSED_PARENT_TEST_COHORT", parentSummarySha256, routeRule: protocol.routeRule, arm })
      const snapshot = yield* runtime.snapshot; yield* save(join(child, "frozen.json"), { stateSha256: stateHash(r, snapshot), revision: snapshot.canonical.revision })
    }))
    yield* save(join(child, "initialization-read-audit.json"), initialized.reads)
  }
  return { status: "INITIALIZED", model: models.data[0].id }
})

const run = root => Effect.gen(function* () {
  const whole = yield* scope(root), r = yield* runtime()
  yield* save(join(root, "run-started.json"), { at: new Date().toISOString(), pid: process.pid })
  const events = [], started = performance.now()
  for (const item of schedule(whole.cases)) {
    const child = whole.children[item.arm].root, p = yield* childScope(child)
    const eventStarted = performance.now()
    const decision = item.arm === "fixed_router" ? route(item.c.question) : { selectedOperator: "reasoned", eligible: false, elapsedMs: null, rule: "ALWAYS_REASONED_BASELINE" }
    const label = labelFor(item.c, decision.selectedOperator)
    const reads = yield* runRows(child, p, r, [{ c: item.c, op: decision.selectedOperator, label }], childScope)
    events.push({ arm: item.arm, caseId: item.c.id, label, route: decision, startedOffsetMs: eventStarted - started, endToEndMs: performance.now() - eventStarted, reads })
  }
  yield* save(join(root, "run-events.json"), { startedAt: new Date(Date.now() - (performance.now() - started)).toISOString(), elapsedMs: performance.now() - started, events })
  return { status: "RUN_COMPLETE_CHECK_PENDING", executions: events.length }
})

const total = (rows, field) => rows.reduce((sum, row) => sum + (field === "tokens" || field === "elapsedMs" ? row[field] : Number(row.assessment[field] === true)), 0)
const readRows = root => Effect.gen(function* () { const rows = []; for (const name of yield* io(() => readdir(join(root, "rows")))) rows.push(yield* json(join(root, "rows", name))); return rows })
const check = root => Effect.gen(function* () {
  const whole = yield* scope(root), r = yield* runtime(), byArm = {}, stats = [], fingerprints = new Set(), cases = new Map(whole.cases.map(c => [c.id, c]))
  for (const arm of arms) {
    const child = whole.children[arm].root, p = yield* childScope(child), rows = yield* readRows(child), frozen = yield* json(join(child, "frozen.json")), model = (yield* json(join(child, "model.json"))).id, seen = new Set()
    const expected = whole.cases.map(c => labelFor(c, arm === "always_reasoned" ? "reasoned" : route(c.question).selectedOperator))
    yield* need(rows.length === expected.length && new Set(rows.map(row => row.label)).size === expected.length && expected.every(label => rows.some(row => row.label === label)), "Incomplete or duplicated arm")
    const audited = yield* inStore(r, child, runtime => auditRows(child, p, r, runtime, rows, model, frozen, seen), true), usage = yield* ledger(child)
    yield* need(seen.size === usage.calls && usage.calls <= p.maximumCalls && usage.tokens <= p.maximumTokens, "Native wire or child budget mismatch")
    for (const id of seen) { const reply = yield* json(join(child, "wire", `${id}-response.json`)); yield* need(reply.response.model === model, "Provider model changed"); fingerprints.add(reply.response.system_fingerprint ?? "UNREPORTED") }
    byArm[arm] = Object.fromEntries(rows.map(row => [row.caseId, row])); stats.push({ arm, ...usage, rows: rows.length, nativeWireVerified: true, reads: audited.reads })
  }
  const baseline = whole.cases.map(c => byArm.always_reasoned[c.id]), routed = whole.cases.map(c => byArm.fixed_router[c.id])
  const events = yield* json(join(root, "run-events.json")), calls = stats.reduce((n, s) => n + s.calls, 0), tokens = stats.reduce((n, s) => n + s.tokens, 0)
  yield* need(calls <= whole.maximumCalls && tokens <= whole.maximumTokens, "Total budget exceeded")
  const chosenDirect = routed.filter(row => row.operator === "direct").map(row => row.caseId)
  const panels = Object.fromEntries(["primary", "trigger"].map(panel => {
    const ids = whole.cases.filter(c => c.panel === panel).map(c => c.id)
    const summarize = rows => ({ grounded: total(ids.map(id => rows[id]), "correct"), labels: total(ids.map(id => rows[id]), "labelCorrect"), tokens: total(ids.map(id => rows[id]), "tokens"), providerWallMs: total(ids.map(id => rows[id]), "elapsedMs") })
    return [panel, { cases: ids.length, selectedDirect: ids.filter(id => byArm.fixed_router[id].operator === "direct").length, always_reasoned: summarize(byArm.always_reasoned), fixed_router: summarize(byArm.fixed_router) }]
  }))
  const summary = { status: "VERIFIED_NATIVE_LIVE_ROUTING_COST", holdoutOpened: false, wMode: "FROZEN_AUDIT", arms: {
    always_reasoned: { calls: total(baseline, "stages"), grounded: total(baseline, "correct"), labels: total(baseline, "labelCorrect"), tokens: total(baseline, "tokens"), providerWallMs: total(baseline, "elapsedMs") },
    fixed_router: { calls: total(routed, "stages"), grounded: total(routed, "correct"), labels: total(routed, "labelCorrect"), tokens: total(routed, "tokens"), providerWallMs: total(routed, "elapsedMs"), selectedDirect: chosenDirect.length, selectedDirectCaseIds: chosenDirect,
      routeComputeMs: events.events.filter(e => e.arm === "fixed_router").reduce((n, e) => n + e.route.elapsedMs, 0) }
  }, paired: { baselineOnlyGrounded: whole.cases.filter(c => byArm.always_reasoned[c.id].assessment.correct === true && byArm.fixed_router[c.id].assessment.correct !== true).map(c => c.id),
    routedOnlyGrounded: whole.cases.filter(c => byArm.always_reasoned[c.id].assessment.correct !== true && byArm.fixed_router[c.id].assessment.correct === true).map(c => c.id) },
    panels, execution: { elapsedMs: events.elapsedMs, events: events.events.map(e => ({ arm: e.arm, caseId: e.caseId, label: e.label, endToEndMs: e.endToEndMs, route: e.route })) }, stats, newCalls: calls, newTokens: tokens, providerFingerprints: [...fingerprints], nativeWireVerified: true, inference: protocol.inference }
  summary.arms.always_reasoned.calls = stats.find(s => s.arm === "always_reasoned").calls
  summary.arms.fixed_router.calls = stats.find(s => s.arm === "fixed_router").calls
  summary.delta = { tokens: summary.arms.fixed_router.tokens - summary.arms.always_reasoned.tokens, grounded: summary.arms.fixed_router.grounded - summary.arms.always_reasoned.grounded, labels: summary.arms.fixed_router.labels - summary.arms.always_reasoned.labels, providerWallMs: summary.arms.fixed_router.providerWallMs - summary.arms.always_reasoned.providerWallMs }
  yield* save(join(root, "summary.json"), summary); return summary
})

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, rootArg, dataRoot, parent] = process.argv.slice(2)
  const root = resolve(rootArg ?? "")
  const program = command === "prepare" ? prepare(root, resolve(dataRoot ?? ""), resolve(parent ?? "")) : command === "initialize" ? initialize(root) : command === "run" ? run(root) : command === "check" ? check(root) : Effect.fail(new Error("Use --help"))
  if (command === "--help" || !command) console.log("live-routing-cost.mjs prepare NEW_MANAGED_ROOT HYDRATED_SCIFACT_ROOT ARCHIVED_QUALITY_ROOT | initialize ROOT | run ROOT | check ROOT. Live paired frozen-W audit, 30 public train cases, at most 120 provider calls and 480000 provider tokens; no sealed holdout.")
  else { const result = await Effect.runPromise(Effect.either(program)); console.log(JSON.stringify(Either.isLeft(result) ? { status: "FAILED_OR_NOT_READY", error: String(result.left), detail: result.left.detail } : result.right)); if (Either.isLeft(result)) process.exitCode = 1 }
}
