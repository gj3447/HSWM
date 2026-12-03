#!/usr/bin/env node
/**
 * Weak-link acceptance A8 (remedy R8) with the split criterion of R9: the A1 design, where the rule
 * composition is also done in code.
 *
 *   - prediction: deterministic-semantic-prediction (as in A1);
 *   - learning: when the recorded assisted view's rule-search tool reports one train-consistent function
 *     for the round's controller, controller-rule-composition writes it into that controller's entry of an
 *     hswm-controller-program/v1 object and the learning response is produced in code; otherwise the
 *     request needs the provider. Without an approval the run refuses any provider call (NOT_READY);
 *   - the gate's semanticChanged is the per-controller Boolean decision.
 * Reported contrasts (R9): cumulative = audit(final) - audit(before learning); round r = audit(effective
 * after r) - audit(control-r); C15 retention = audit_C15(final) - audit_C15(after round 1).
 *
 *   node _research/controller_composition_v1/run.mjs run NEW_OUT NATIVE_ROOT [APPROVAL_JSON]
 * NATIVE_ROOT is an HSWM checkout at the preregistered commit with src/hswm/effect-runtime/dist built.
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { join, resolve, dirname } from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const hswm = resolve(here, "../..")
const likeness = resolve(hswm, "../HSWM_LIKENESS")
const protocolPath = join(here, "protocol.v1.json")
const pre = JSON.parse(readFileSync(protocolPath, "utf8"))
const sha = data => createHash("sha256").update(data).digest("hex")
const need = (ok, message) => { if (!ok) throw new Error(message) }
const lib = path => import(pathToFileURL(join(likeness, path)).href)

const [action, outArg, nativeArg, approvalArg] = process.argv.slice(2)
need(action === "run" && outArg && nativeArg, "usage: run NEW_OUT NATIVE_ROOT [APPROVAL_JSON]")
const out = resolve(outArg), native_root = resolve(nativeArg), dry = false, providerAllowed = Boolean(approvalArg)
need(!existsSync(out), "output directory must be new")
const nativeCommit = execFileSync("git", ["-C", native_root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim()
need(execFileSync("git", ["-C", native_root, "status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).trim() === "", "NOT_READY: native root has tracked changes")
need(nativeCommit.startsWith(pre.native.commit), `NOT_READY: native root is at ${nativeCommit}, protocol froze ${pre.native.commit}`)
const pinned = Object.fromEntries(pre.pins.map(p => [p.path, p.sha256]))
for (const [path, expected] of Object.entries(pinned)) {
  const full = path.startsWith("native:") ? join(native_root, path.slice(7)) : join(likeness, path)
  need(sha(readFileSync(full)) === expected, `NOT_READY: pinned file changed: ${path}`)
}
const cell = { base_url: pre.endpoint, model: pre.model, max_tokens: 1024 }
let approval = null
if (providerAllowed) {
  approval = JSON.parse(readFileSync(resolve(approvalArg), "utf8"))
  need(approval.purpose.startsWith(pre.approval_purpose) && approval.endpoint === pre.endpoint && approval.model === pre.model &&
       approval.perExperimentCaps?.A8 >= pre.provider_call_cap_total && Date.parse(approval.expiresAt) > Date.now() &&
       typeof approval.revocation === "string" && approval.revocation.length > 0, "NOT_READY: approval missing, expired or out of scope")
}

const { Effect } = await lib("node_modules/effect/dist/esm/index.js")
const { loadNative } = await lib("tools/continuous-learning/native.mjs")
const { io, json, write, directory, command, readJson } = await lib("tools/continuous-learning/io.mjs")
const { semanticChangeAcrossTasks } = await lib("tools/continuous-learning/semantic-change.mjs")
const { followupProtocol, pairedCounts } = await lib("dist/continuous-learning-v2.js")
const { actorEvent, trainingOutcome, assessBits, decideContinualGate, continualMetrics } = await lib("dist/continuous-learning.js")
const { renderAssistedTask } = await lib("dist/continuous-learning-induction.js")
const { routeSemanticPrediction } = await import(pathToFileURL(join(native_root, "src/hswm/effect-runtime/dist/deterministic-semantic-prediction.js")).href)
const { composeControllerRule } = await import(pathToFileURL(join(native_root, "src/hswm/effect-runtime/dist/controller-rule-composition.js")).href)
const protocol = followupProtocol()
need(sha(json(protocol)) === pre.continual_protocol_sha256, "NOT_READY: continual protocol differs from the preregistered one")

/** Deterministic-first transport; the provider branch is the recorded assisted transport, unchanged in its request. */
const transport = (wire, seed, native, parent) => {
  const calls = []
  let provider = 0
  const http = { postJson: request => Effect.gen(function* () {
    const original = JSON.parse(new TextDecoder().decode(request.body))
    const payload = JSON.parse(original.messages.find(m => m.role === "user").content)
    const view = renderAssistedTask(payload), learning = view.learning
    const id = `call-${String(calls.length).padStart(3, "0")}`
    let delegation = null
    if (!learning) {
      const route = routeSemanticPrediction(payload.frame.relation.semantic.semanticText, payload.frame.event)
      if (route._tag === "Deterministic") {
        const content = JSON.stringify({ prediction: route.prediction, uncertainty: route.uncertainty })
        calls.push({ id, kind: "PREDICTION", executor: "DETERMINISTIC_RULE", realProviderCall: false })
        yield* write(join(wire, id + ".deterministic.json"), { payload, prediction: route.prediction, uncertainty: route.uncertainty })
        return new TextEncoder().encode(JSON.stringify({ model: cell.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] }))
      }
      delegation = route.reason
    }
    if (learning) {
      const tool = JSON.parse(view.message).toolEvidence
      const prior = payload.frame.relation.semantic
      if (tool?.status === "UNIQUE_WITHIN_RESTRICTED_GRAMMAR" && tool.candidates.length === 1) {
        const composed = composeControllerRule(prior.semanticText, tool.controller, tool.candidates[0].expression, protocol.tasks)
        if (composed._tag === "Right") {
          const content = JSON.stringify({ semanticText: composed.right, disposition: prior.disposition,
            uncertainty: `rule for ${tool.controller} is the unique train-consistent function within the tool's restricted grammar; other controllers unchanged`,
            exceptionRefs: prior.exceptionRefs })
          calls.push({ id, kind: "LEARNING", executor: "CODE_COMPOSITION", realProviderCall: false, tool: { controller: tool.controller, expression: tool.candidates[0].expression } })
          yield* write(join(wire, id + ".composition.json"), { payload, tool, semanticText: composed.right })
          return new TextEncoder().encode(JSON.stringify({ model: cell.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] }))
        }
        delegation = { code: "COMPOSITION_REFUSED", detail: composed.left.detail, caseIndex: null }
      } else delegation = { code: "NO_UNIQUE_TOOL_CANDIDATE", detail: tool?.status ?? "missing tool evidence", caseIndex: null }
    }
    need(providerAllowed, `NOT_READY: a provider call is needed (${JSON.stringify(delegation)}) and this run has no approval`)
    need(provider < pre.provider_call_cap_per_seed, "Frozen per-seed provider call cap exhausted")
    need(Date.parse(approval.expiresAt) > Date.now(), "Approval expired during the run")
    provider += 1
    const properties = learning ? { semanticText: { type: "string" }, disposition: { type: "string" }, uncertainty: { type: "string" }, exceptionRefs: { type: "array", items: { type: "string" } } }
      : { prediction: { type: "string", pattern: `^[01]{${view.count}}$` }, uncertainty: { type: "string" } }
    const actual = { model: cell.model, temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, seed,
      max_tokens: learning ? 512 : 256, chat_template_kwargs: { enable_thinking: false },
      structured_outputs: { json: { type: "object", additionalProperties: false, required: Object.keys(properties), properties } },
      messages: [{ role: "user", content: view.message }] }
    const entry = { id, kind: learning ? "LEARNING" : "PREDICTION", executor: "PROVIDER", realProviderCall: true, delegation, response: null, failure: null, elapsedMs: null }
    calls.push(entry)
    yield* write(join(wire, id + ".request.json"), { payload, request: actual, delegation })
    const start = yield* Effect.sync(() => performance.now())
    const result = yield* Effect.either(io("bounded model inference", async signal => {
      const r = await fetch(cell.base_url + "/chat/completions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(actual),
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) })
      const bytes = new Uint8Array(await r.arrayBuffer()); need(bytes.length < 1024 * 1024, "Oversized response")
      const raw = JSON.parse(new TextDecoder().decode(bytes)); need(r.ok, `HTTP ${r.status}`); return { raw, bytes }
    }))
    entry.elapsedMs = yield* Effect.sync(() => performance.now() - start)
    if (result._tag === "Left") entry.failure = String(result.left); else entry.response = result.right.raw
    yield* write(join(wire, id + ".result.json"), { response: entry.response, failure: entry.failure, elapsedMs: entry.elapsedMs })
    yield* Effect.sync(() => console.log(JSON.stringify({ seed, call: id, kind: entry.kind, elapsedMs: Math.round(entry.elapsedMs), finish: entry.response?.choices?.[0]?.finish_reason ?? entry.failure })))
    if (result._tag === "Left") return yield* Effect.fail(result.left)
    need(result.right.raw.model === cell.model, "Unexpected server model")
    return result.right.bytes
  }) }
  return { http, calls }
}

const predict = (native, path, cases, http, chunkSize = 8) => Effect.gen(function* () {
  const state = yield* native.state(path), chunks = []
  for (let i = 0; i < cases.length; i += chunkSize) {
    const part = cases.slice(i, i + chunkSize)
    const result = yield* Effect.either(native.predict(path, actorEvent(part), cell, http))
    chunks.push({ uids: part.map(c => c.uid), trace: result._tag === "Right" ? result.right : null, failure: result._tag === "Left" ? String(result.left) : null })
  }
  const bits = chunks.every(c => c.trace && new RegExp(`^[01]{${c.uids.length}}$`).test(c.trace.prediction)) ? chunks.map(c => c.trace.prediction).join("") : null
  need((yield* native.state(path)).canonicalSha256 === state.canonicalSha256, "Prediction changed canonical state")
  return { state, chunks, assessment: assessBits(cases, bits) }
})

const executeRound = (root, round, ctx) => Effect.gen(function* () {
  const { native, http } = ctx
  const prior = round === 1 ? null : yield* readJson(join(root, `round-${round - 1}.json`))
  const parentRoot = prior?.effectiveRoot ?? "initial", parent = yield* native.state(join(root, parentRoot))
  ctx.parent = parent
  const candidateRoot = `candidate-${round}`, controlRoot = `control-${round}`, task = protocol.tasks[round - 1]
  const cases = protocol.cases.filter(c => c.task === task && c.split === "train")
  yield* command("cp", ["-a", "--", join(root, parentRoot), join(root, candidateRoot)])
  const training = yield* predict(native, join(root, candidateRoot), cases, http, 24)
  need(training.chunks.length === 1 && training.chunks[0].trace, "Training trace failed: no learning attempt/retry")
  const trace = training.chunks[0].trace
  const outcome = yield* native.outcome(join(root, candidateRoot), trace, trainingOutcome(cases))
  yield* command("cp", ["-a", "--", join(root, candidateRoot), join(root, controlRoot)])
  const control = (yield* native.learn(join(root, controlRoot), trace, outcome, cell, native.evidenceOnly(parent), `a8-${round}-control`)).state
  const proposal = yield* Effect.either(native.learn(join(root, candidateRoot), trace, outcome, cell, http, `a8-${round}-candidate`))
  const candidate = proposal._tag === "Right" ? proposal.right.state : null, evidence = [], comparisons = []
  if (candidate) for (const seenTask of protocol.tasks.slice(0, round)) {
    const gateCases = protocol.cases.filter(c => c.task === seenTask && c.split === "gate"), arms = {}
    for (const arm of round % 2 ? ["before", "after"] : ["after", "before"])
      arms[arm] = yield* predict(native, join(root, arm === "before" ? parentRoot : candidateRoot), gateCases, http)
    evidence.push({ task: seenTask, ...arms }); comparisons.push({ task: seenTask, before: arms.before.assessment, after: arms.after.assessment })
  }
  const semanticChange = candidate ? semanticChangeAcrossTasks(parent.semantic.semanticText, candidate.semantic.semanticText, protocol.tasks) : null
  const semanticChanged = !!semanticChange?.changed
  const gate = candidate ? decideContinualGate(protocol, task, comparisons, semanticChanged) : { decision: "RETAIN_PARENT", reasons: ["REVISION_FAILED"], scope: "EMPIRICAL_GATE" }
  const stringGate = candidate ? decideContinualGate(protocol, task, comparisons, semanticChange.stringChanged) : gate
  const accepted = gate.decision === "ACCEPT_CANDIDATE"
  const result = { round, task, parentRoot, parent, candidateRoot, candidate, controlRoot, control, training, outcome, semanticChange, semanticChanged, gate, stringGate, evidence,
    failure: proposal._tag === "Left" ? String(proposal.left) : null, effectiveRoot: accepted ? candidateRoot : parentRoot, effectiveState: accepted ? candidate : parent }
  yield* write(join(root, `round-${round}.json`), result)
  yield* Effect.sync(() => console.log(json({ seed: ctx.seed, round, task, gate: gate.decision, reasons: gate.reasons, candidateRule: candidate?.semantic.semanticText ?? null })))
  return result
})

const audit = (root, ctx) => Effect.gen(function* () {
  const { native, http, seed } = ctx
  const rounds = yield* Effect.forEach([1, 2], i => readJson(join(root, `round-${i}.json`)))
  const stages = ["initial", ...rounds.map(r => r.effectiveRoot)]
  const arms = { GATED: stages[2], CONTROL: rounds[1].controlRoot, UNGATED: rounds[1].candidateRoot }
  const observations = [], armObservations = []
  for (const [ti, task] of protocol.tasks.entries()) {
    const cases = protocol.cases.filter(c => c.task === task && c.split === "audit")
    for (const stage of ti % 2 ? [2, 0, 1] : [0, 1, 2])
      observations.push({ stage, task, stateRoot: stages[stage], ...yield* predict(native, join(root, stages[stage]), cases, http) })
    for (const [arm, stateRoot] of Object.entries(arms))
      if (existsSync(join(root, stateRoot))) armObservations.push({ arm, task, stateRoot, ...yield* predict(native, join(root, stateRoot), cases, http) })
  }
  observations.sort((a, b) => a.stage - b.stage || a.task.localeCompare(b.task))
  const matrix = [0, 1, 2].map(stage => protocol.tasks.map(t => observations.find(o => o.stage === stage && o.task === t).assessment))
  const correct = arm => armObservations.filter(o => o.arm === arm).reduce((n, o) => n + o.assessment.correct, 0)
  const totals = Object.fromEntries(Object.keys(arms).map(arm => [arm, correct(arm)]))
  const total = stateRoot => observations.filter(o => o.stateRoot === stateRoot).reduce((n, o) => n + o.assessment.correct, 0)
  const controlAudit = []
  for (const round of rounds) {
    let n = 0
    for (const task of protocol.tasks) n += (yield* predict(native, join(root, round.controlRoot), protocol.cases.filter(c => c.task === task && c.split === "audit"), http)).assessment.correct
    controlAudit.push(n)
  }
  const stageTask = (stage, task) => observations.find(o => o.stage === stage && o.task === task).assessment.correct
  const contrasts = { cumulative: matrix[2].reduce((n, a) => n + a.correct, 0) - matrix[0].reduce((n, a) => n + a.correct, 0),
    rounds: rounds.map((r, i) => ({ round: r.round, effect: matrix[i + 1].reduce((n, a) => n + a.correct, 0) - controlAudit[i], controlInheritsEarlierRounds: i > 0 })),
    retentionC15: stageTask(2, protocol.tasks[0]) - stageTask(1, protocol.tasks[0]) }
  const report = { schema: "hswm-controller-composition-report/v1", contrasts, seed, protocolSha256: pre.continual_protocol_sha256, tasks: protocol.tasks,
    rules: { GATED: rounds[1].effectiveState.semantic.semanticText, CONTROL: rounds[1].control.semantic.semanticText, UNGATED: rounds[1].candidate?.semantic.semanticText ?? null },
    arms, auditCorrect: totals, auditDenominator: 64, gatedMinusControl: totals.GATED - totals.CONTROL,
    gates: rounds.map(r => ({ round: r.round, decision: r.gate.decision, reasons: r.gate.reasons, stringDecision: r.stringGate.decision })),
    metrics: continualMetrics(protocol.tasks, matrix), paired: protocol.tasks.map((task, i) => ({ task, ...pairedCounts(matrix[0][i], matrix[2][i]) })),
    calls: { provider: ctx.calls.filter(c => c.realProviderCall).length, deterministic: ctx.calls.filter(c => c.executor === "DETERMINISTIC_RULE").length,
             delegated: ctx.calls.filter(c => c.delegation).map(c => ({ id: c.id, reason: c.delegation })) },
    observations, armObservations, auditLabelsUsedForLearning: false, dryRun: dry }
  yield* write(join(root, "report.json"), report)
  return report
})

const main = Effect.gen(function* () {
  yield* directory(out)
  const native = yield* loadNative(native_root)
  if (providerAllowed) {
    const reach = yield* io("bounded reachability check", async signal => {
      const r = await fetch(cell.base_url + "/models", { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) })
      return { status: r.status, servedIds: (await r.json()).data.map(m => m.id) }
    })
    need(reach.status === 200 && reach.servedIds.includes(cell.model), "NOT_READY: endpoint unreachable or model not served")
    yield* write(join(out, "reachability.json"), { ...reach, observedAt: new Date().toISOString() })
  }
  yield* write(join(out, "manifest.json"), { schema: "hswm-controller-composition-run/v1", providerAllowed, preregistrationSha256: sha(readFileSync(protocolPath)),
    nativeCommit, dryRun: dry, approval: approval && { purpose: approval.purpose, expiresAt: approval.expiresAt, userWords: approval.userWords }, startedAt: new Date().toISOString() })
  const reports = []
  const contexts = []
  for (const seed of pre.seeds) {
    const run = join(out, `seed-${seed}`)
    yield* directory(run); yield* directory(join(run, "wire")); yield* directory(join(run, "initial"))
    yield* native.seed(join(run, "initial"))
    const ctx = { native, seed, parent: null }
    Object.assign(ctx, transport(join(run, "wire"), seed, native, () => ctx.parent))
    contexts.push({ run, ctx })
    for (const round of [1, 2]) yield* executeRound(run, round, ctx)
  }
  yield* write(join(out, "audit-started.json"), { learningSealed: true })
  for (const { run, ctx } of contexts) reports.push(yield* audit(run, ctx))
  const pass = reports.every(r => r.contrasts.cumulative >= pre.criterion.minimum_cumulative && r.contrasts.retentionC15 >= 0)
  const summary = { schema: "hswm-controller-composition-summary/v1", preregistrationSha256: sha(readFileSync(protocolPath)), nativeCommit, dryRun: dry,
    seeds: reports.map(r => ({ seed: r.seed, contrasts: r.contrasts, auditCorrect: r.auditCorrect, rules: r.rules, gates: r.gates, calls: r.calls })),
    providerCalls: reports.reduce((n, r) => n + r.calls.provider, 0), acceptance: { A8: pass ? "PASSED" : "FAILED" } }
  yield* write(join(out, "summary.json"), summary)
  yield* Effect.sync(() => console.log(json(summary)))
})
Effect.runPromise(main).catch(e => { console.error(String(e)); process.exitCode = 1 })
