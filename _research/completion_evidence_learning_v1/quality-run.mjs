#!/usr/bin/env node
/** Sealed development -> fresh paired evaluation of native short-code programs. */
import { channel } from "node:diagnostics_channel"
import { readFile, writeFile, mkdir, readdir, realpath } from "node:fs/promises"
import { resolve, join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { io, need, json, save, boundedJson, ledger, verifyNativeStorage, withStore } from "./run.mjs"
import { pinsFor, outputProblem } from "./judgment-run.mjs"
import { actualTokens } from "./guards.mts"
import { canonical, sha256 } from "./domain.mts"
import { loadFreshJudgments, boundaryCases } from "./judgment-data.mjs"
import { judge, sourceFor, inputFor, eventFor, judgmentOptions, validateDataset } from "./judgment-domain.mts"
import { shortOptions, assessShort } from "./short-judgment.mts"
import { runtime, programsFor, seedQuality, inStore, stateHash, spec, decision, executeQuality } from "./quality-native.mjs"
import { parseJson } from "../../src/hswm/effect-runtime/dist/adaptive-domain.js"
import { validUncertaintyFormat } from "../../src/hswm/effect-runtime/dist/adaptive-output-domain.js"

const self = fileURLToPath(import.meta.url), here = dirname(self)
const protocol = { contract: "hswm-short-judgment/v2", transport: "http://127.0.0.1:18801/v1", presentation: "execution_tail", maxTokens: 384,
  evaluator: "SCIFACT_LABEL_AND_RATIONALE/v2", sampling: { temperature: 0.7, top_p: 0.8, seed: 20261104 },
  maximumCalls: 200, maximumTokens: 1500000, durationMs: 7200000,
  variants: { direct: "Original two-stage JSON-action baseline, execution_tail", short: "One-stage short codes with authored examples, execution_tail",
    reasoned: "Source comparison then short codes, complete original frames plus literal source_judgment_tail" },
  development: "Choose highest grounded score, then insufficient recall, then short over reasoned; require dev >=8/12 labels, >=6/12 grounded, >=3/4 insufficient; authored boundary >=7/8 grounded.",
  acceptance: "Fresh test: >=3 more grounded correct than paired direct, insufficient >=6/10, supported/refuted correct no more than one below direct, and no malformed/ungrounded admitted assertion. No population or W-learning claim." }
const prepare = (root, data) => Effect.gen(function* () {
  yield* need(!!process.env.STORAGE_ARTIFACT_DIR && (yield* io(() => realpath(dirname(root)))) === (yield* io(() => realpath(process.env.STORAGE_ARTIFACT_DIR))), "New managed artifact child required")
  const dataset = yield* io(() => loadFreshJudgments(data)), demos = []
  const dev = dataset.previous.cases.filter(c => c.split === "dev" && dataset.previous.pilotIds.includes(c.id)), cases = [...dev, ...dataset.cases, ...boundaryCases]
  yield* io(async () => validateDataset(cases))
  const programs = programsFor(demos), expiresAt = new Date(Date.now() + protocol.durationMs).toISOString()
  yield* io(() => mkdir(root, { mode: 0o700 }))
  for (const dir of ["stores", "rows", "wire", "implementation"]) yield* io(() => mkdir(join(root, dir), { mode: 0o700 }))
  const pins = yield* io(() => pinsFor([self, join(here, "quality-native.mjs"), join(here, "short-judgment.mts"), resolve("src/hswm/effect-runtime/dist/semantic-context-read-session.js")]))
  for (const pin of pins) yield* io(async () => { try { await writeFile(join(root, "implementation", pin.sha256), await readFile(pin.path), { flag: "wx", mode: 0o600 }) } catch (e) { if (e.code !== "EEXIST") throw e } })
  yield* save(join(root, "plan.json"), { ...protocol, root, createdAt: new Date().toISOString(), expiresAt, cases, demos, programs, pins,
    excludedGroups: dataset.excludedGroups, datasetSelection: dataset.selection, schemaAuthority: "ISOLATED_NATIVE_STUDY_NOT_PRODUCTION" })
  yield* save(join(root, "access.json"), { revoked: false, expiresAt, planSha256: sha256(yield* io(() => readFile(join(root, "plan.json")))),
    approvalBasis: "CURRENT_USER_REQUEST_FIX_JUDGMENT", recipient: "designated gj3447 HSWM maintainer", visibility: "LOCAL_ONLY",
    purpose: "Native source-bound judgment repair and fresh paired evaluation",
    mappings: [{ resource: "urn:hswm:short-judgment:v2", workspace: "selected-hswm-project", representation: root, capability: "ISOLATED_NATIVE_STATE_AND_AUDIT" },
      { resource: "urn:scifact:source-pinned-v1", workspace: "selected-public-dataset", representation: resolve(data), capability: "PINNED_READ_ONLY" },
      { resource: "urn:hswm:existing-model", workspace: "existing-loopback", representation: protocol.transport, capability: "ONE_MODELS_GET_AND_200_BOUNDED_TOKENIZE_COMPLETIONS" }],
    transmitted: ["complete public abstract and current claim", "fixed authored and expert-labelled training examples", "native source and program identities"],
    excluded: ["evaluation labels and rationales", "split and private paths", "credentials"], revocation: "Set revoked:true; every model boundary rechecks access. No retry or renewal." })
  return { root, cases: cases.length, newTest: dataset.cases.length, trainingDemos: demos.map(c => c.id) }
})
const scope = root => Effect.gen(function* () {
  const p = yield* json(join(root, "plan.json")), access = yield* json(join(root, "access.json"))
  yield* need(p.root === root && access.revoked === false && access.expiresAt === p.expiresAt && Date.now() < Date.parse(p.expiresAt) &&
    access.planSha256 === sha256(yield* io(() => readFile(join(root, "plan.json")))), "Scope changed, revoked or expired")
  for (const [k, v] of Object.entries(protocol)) yield* need(canonical(p[k]) === canonical(v), "Protocol changed")
  for (const pin of p.pins) yield* need(sha256(yield* io(() => readFile(pin.path))) === pin.sha256, `Pinned source changed: ${pin.path}`)
  return p
})
const initialize = root => Effect.gen(function* () {
  const p = yield* scope(root), r = yield* runtime()
  yield* save(join(root, "initialize-started.json"), { pid: process.pid })
  const models = yield* io(async () => { const res = await fetch(p.transport + "/models", { signal: AbortSignal.timeout(10000) }); if (!res.ok) throw new Error(`Models ${res.status}`); return boundedJson(res) })
  yield* need(models.data?.length === 1 && typeof models.data[0].id === "string", "Ambiguous model")
  yield* save(join(root, "model.json"), { id: models.data[0].id, registration: models, checkpoint: "PROVIDER_DECLARATION_NOT_WEIGHT_ATTESTATION" })
  yield* verifyNativeStorage(root, r.NodePosixFileSystem)
  const initialization = yield* inStore(r, root, rt => Effect.gen(function* () {
    yield* seedQuality(r, rt, p.cases, p.programs, { sourceLock: JSON.parse(yield* io(() => readFile(join(here, "judgment-sources.v1.json"), "utf8"))), trainingDemos: p.demos })
    const state = yield* rt.snapshot; yield* save(join(root, "frozen.json"), { stateSha256: stateHash(r, state), revision: state.canonical.revision })
  }))
  yield* save(join(root, "initialization-read-audit.json"), initialization.reads)
  return { status: "INITIALIZED" }
})
const transportWire = channel("hswm:routing-transport-wire")
const noteTransport = (path, arm, number, label, body) => {
  if (transportWire.hasSubscribers && ["always_reasoned", "fixed_router"].includes(arm)) {
    transportWire.publish({ path, arm, number, label, requestSha256: sha256(body) })
  }
}

export const client = (root, p, r, model, label, ids, verifyScope = scope, verifyResponseReceipt, expectedWireNumber, storedRequest) => ({ postJson: request => Effect.gen(function* () {
  yield* verifyScope(root)
  const prepared = storedRequest !== undefined && !ids.includes(storedRequest.number) ? storedRequest : undefined
  const used = prepared === undefined ? yield* ledger(root) : prepared.used
  const number = used.calls + 1, body = JSON.parse(new TextDecoder().decode(request.body))
  if (prepared !== undefined) {
    yield* need(number === prepared.number && prepared.requestBody.equals(Buffer.from(request.body)),
      "Rebuilt request differs from the stored, undispatched request")
    yield* prepared.confirm()
  }
  yield* need(expectedWireNumber === undefined || number === expectedWireNumber, "The next wire ordinal changed before dispatch")
  yield* need(number <= p.maximumCalls && request.url === p.transport + "/chat/completions" && body.model === model && body.max_tokens === p.maxTokens &&
    Object.entries(p.sampling).every(([k, v]) => body[k] === v), "Request outside registered scope")
  const counted = yield* io(async () => {
    noteTransport("/tokenize", p.arm, number, label, request.body)
    const res = await fetch(p.transport.replace(/\/v1$/, "") + "/tokenize", { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ model, messages: body.messages }),
      signal: AbortSignal.timeout(10000) })
    if (!res.ok) throw new Error(`Tokenizer ${res.status}`)
    return boundedJson(res)
  })
  yield* need(Number.isSafeInteger(counted.count) && counted.count > 0 && Number.isSafeInteger(counted.max_model_len) && counted.count + p.maxTokens <= counted.max_model_len &&
    used.tokens + counted.count + p.maxTokens <= p.maximumTokens && request.body.length <= 524288, "Token/wire bound exceeded; no truncation")
  yield* verifyScope(root)
  if (prepared !== undefined) {
    const earlier = prepared.tokenizer
    yield* need(counted.count === earlier.count && counted.max_model_len === earlier.max_model_len &&
      (earlier.tokens === undefined || Array.isArray(counted.tokens) && canonical(counted.tokens) === canonical(earlier.tokens)),
      "Current tokenizer differs from the stored request's count, context or token IDs")
    yield* prepared.confirm()
  } else {
    yield* save(join(root, "wire", `${number}-request.json`), body)
    yield* save(join(root, "wire", `${number}-tokens.json`), counted)
    yield* io(() => writeFile(join(root, "wire", `${number}-request.body`), request.body, { flag: "wx", mode: 0o600 }))
  }
  yield* Effect.sync(() => noteTransport("/v1/chat/completions", p.arm, number, label, request.body))
  const start = performance.now(), raw = yield* r.NativeAdaptiveHttpClient.postJson({ ...request, timeoutMs: 60000 }), elapsedMs = performance.now() - start
  yield* io(() => writeFile(join(root, "wire", `${number}-response.body`), raw, { flag: "wx", mode: 0o600 }))
  if (verifyResponseReceipt !== undefined) yield* io(() => verifyResponseReceipt(number, request.body, raw))
  const response = JSON.parse(new TextDecoder().decode(raw))
  yield* save(join(root, "wire", `${number}-response.json`), { label, elapsedMs, response })
  const tokens = actualTokens(response); yield* need(used.tokens + tokens <= p.maximumTokens, "Actual cost exceeded")
  ids.push(number); return raw
}).pipe(Effect.tapError(e => save(join(root, `failure-${label}.json`), { detail: String(e.detail ?? e.message ?? e) }).pipe(Effect.catchAll(() => Effect.void))),
  Effect.mapError(e => new r.AdaptiveExecutorError({ code: "HTTP_FAILED", detail: String(e) }))) })
export const runRows = (root, p, r, schedule, verifyScope = scope) => Effect.gen(function* () {
  const model = (yield* json(join(root, "model.json"))).id, frozen = yield* json(join(root, "frozen.json"))
  const session = yield* inStore(r, root, rt => Effect.gen(function* () {
    yield* need(stateHash(r, yield* rt.snapshot) === frozen.stateSha256, "Frozen state changed")
    for (const { c, op, label } of schedule) {
      const ids = [], result = yield* executeQuality(r, rt, c, op, p, model, client(root, p, r, model, label, ids, verifyScope))
      yield* need(ids.length === result.stages.length && ids.length >= 1, "Missing observed call")
      let tokens = 0, elapsedMs = 0
      for (const id of ids) { const wire = yield* json(join(root, "wire", `${id}-response.json`)); tokens += actualTokens(wire.response); elapsedMs += wire.elapsedMs }
      yield* save(join(root, "rows", `${label}.json`), { label, caseId: c.id, split: c.split, operator: op, wireIds: ids, tokens, elapsedMs, ...result })
      process.stdout.write(JSON.stringify({ label, ...result.assessment, tokens }) + "\n")
    }
    yield* need(stateHash(r, yield* rt.snapshot) === frozen.stateSha256, "AUDIT mutated canonical state")
  }))
  return session.reads
})
const tableFor = rows => ["direct", "short", "reasoned"].flatMap(operator => ["dev", "test", "regression"].map(split => {
  const part = rows.filter(r => r.operator === operator && r.split === split)
  return { operator, split, total: part.length, labels: part.filter(r => r.assessment.labelCorrect).length, grounded: part.filter(r => r.assessment.correct).length,
    invalid: part.filter(r => r.status !== "COMPLETE").length, tokens: part.reduce((n, r) => n + r.tokens, 0) }
})).filter(r => r.total)
const select = (p, rows) => ["short", "reasoned"].map(op => {
  const dev = rows.filter(r => r.operator === op && r.split === "dev"), edge = rows.filter(r => r.operator === op && r.split === "regression")
  const insufficient = dev.filter(r => p.cases.find(c => c.id === r.caseId).expected.relation === "INSUFFICIENT" && r.assessment.labelCorrect).length
  const grounded = dev.filter(r => r.assessment.correct).length, labels = dev.filter(r => r.assessment.labelCorrect).length, boundary = edge.filter(r => r.assessment.correct).length
  return { operator: op, grounded, labels, insufficient, boundary, eligible: labels >= 8 && grounded >= 6 && insufficient >= 3 && boundary >= 7 }
}).sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.grounded - a.grounded || b.insufficient - a.insufficient || Number(a.operator !== "short") - Number(b.operator !== "short"))[0]
const phase = (root, command) => Effect.gen(function* () {
  const p = yield* scope(root), r = yield* runtime()
  yield* save(join(root, `${command}-started.json`), { pid: process.pid, at: new Date().toISOString() })
  let chosen = null
  if (command === "evaluate") {
    chosen = yield* json(join(root, "selection.json"))
    yield* need(chosen.passed === true, "DEVELOPMENT_FAILED; no evaluation calls")
  }
  const cases = p.cases.filter(c => command === "develop" ? c.split !== "test" : c.split === "test")
  const ops = command === "develop" ? ["short", "reasoned"] : ["direct", chosen.operator]
  const schedule = cases.flatMap((c, i) => (i % 2 ? [...ops].reverse() : ops).map(op => ({ c, op, label: `${c.id}-${op}` })))
  const reads = yield* runRows(root, p, r, schedule)
  yield* save(join(root, `${command}-read-audit.json`), reads)
  const rows = []
  for (const item of schedule) rows.push(yield* json(join(root, "rows", `${item.label}.json`)))
  if (command === "develop") {
    const selected = select(p, rows), passed = selected.eligible
    yield* save(join(root, "selection.json"), { ...selected, passed, developmentRowHash: sha256(canonical(rows)) })
    return { status: "DEVELOPMENT_COMPLETE", selected, passed, table: tableFor(rows) }
  }
  return { status: "EVALUATED_CHECK_PENDING", table: tableFor(rows) }
})
export const auditRows = (root, p, r, rt, rows, model, frozen, seen) => Effect.gen(function* () {
    yield* need(stateHash(r, yield* rt.snapshot) === frozen.stateSha256, "Frozen graph changed")
    for (const row of rows) {
      const c = p.cases.find(c => c.id === row.caseId); let tokens = 0
      yield* need(c && row.label === `${c.id}-${row.operator}` && row.split === c.split && row.stages.length === row.wireIds.length &&
        row.stages.length >= 1 && row.stages.length <= (row.operator === "short" ? 1 : 2), "Case/stage/wire mismatch")
      for (const [index, stage] of row.stages.entries()) {
        const id = row.wireIds[index]; yield* need(!seen.has(id), "Duplicate wire"); seen.add(id)
        const wire = yield* json(join(root, "wire", `${id}-request.json`)), response = (yield* json(join(root, "wire", `${id}-response.json`))).response
        tokens += actualTokens(response)
        const op = row.operator === "direct" ? index === 0 ? "direct" : "judge" : row.operator === "reasoned" && index === 0 ? "direct" : row.operator
        const event = row.operator !== "short" ? canonical(eventFor(c, index === 0 ? "ANALYZE" : "JUDGE", index === 0 ? undefined : row.analysis)) : canonical(inputFor(c))
        const plan = yield* r.prepareSemanticContext(rt, spec(c, op, event)), assembly = yield* r.assembleContextActivation(rt, plan, decision(r, c, op, event))
        const options = op === "direct" ? ["ANALYSIS_COMPLETE"] : op === "judge" ? judgmentOptions : shortOptions, format = op === "direct" ? undefined : "sentence_indices_v1"
        const expectedPhase = op === "direct" ? "ANALYZE" : op === "judge" ? "JUDGE" : "CLASSIFY"
        yield* need(stage.phase === expectedPhase, "Stage phase changed")
        yield* need(stage.event === event && stage.planSha256 === plan.planSha256 && wire.model === model && wire.max_tokens === p.maxTokens &&
          Object.entries(p.sampling).every(([k, v]) => wire[k] === v) && wire.messages[0].content === (yield* r.renderVerifiedContextPrompt(assembly.assembly, row.operator === "reasoned" ? "source_judgment_tail" : p.presentation)) &&
          canonical(wire.response_format) === canonical(r.predictionResponseFormat(options, format)), "Wire differs from complete native source/program")
        yield* need(assembly.assembly.payload.frames[0].roles.find(x => x.role === "evidence").contentUtf8 === sourceFor(c), "Source differs")
        for (const [name, value] of [["request", wire], ["response", response]]) {
          const bytes = yield* io(() => readFile(join(root, "wire", `${id}-${name}.body`))), content = { mediaType: `application/vnd.hswm.context-wire-${name}-v1+json`, sha256: sha256(bytes), byteLength: bytes.length }
          yield* need(sha256(yield* rt.readContent(content)) === content.sha256 && canonical(JSON.parse(new TextDecoder().decode(bytes))) === canonical(value), "Wire missing from native CAS")
        }
        const problem = op === "direct" || op === "judge" ? outputProblem(c, stage.phase, response.choices[0].message.content) : shortFailure(response.choices[0].message.content)
        if (stage.error !== null) yield* need(row.status === "INVALID_OUTPUT" && index === row.stages.length - 1 && problem === stage.error.code, "Failed output not reproduced")
        else yield* need(problem === null, "Malformed output accepted")
        if (stage.result) {
          const trace = stage.result.execution.trace, actual = JSON.parse(response.choices[0].message.content)
          yield* need(stage.result.status === "AUDITED" && stage.result.proposal === null && actual.prediction === trace.prediction && actual.uncertainty === trace.uncertainty, "Native result differs from provider")
          const original = JSON.parse(new TextDecoder().decode(yield* rt.readContent(trace.traceContent)))
          const { traceContent: _ignored, ...traceBody } = trace
          const nativeRequest = JSON.parse(new TextDecoder().decode(yield* rt.readContent(original.requestContent)))
          const nativeWire = JSON.parse(new TextDecoder().decode(yield* rt.readContent(original.transport.request)))
          const nativeResponse = JSON.parse(new TextDecoder().decode(yield* rt.readContent(original.transport.response)))
          yield* need(canonical(original) === canonical(traceBody) && canonical(nativeRequest.assembly) === canonical(assembly.assembly) &&
            nativeRequest.prompt === wire.messages[0].content && canonical(nativeWire) === canonical(wire) && canonical(nativeResponse) === canonical(response), "Stored trace/request binding changed")
          if (op === "direct") yield* need(stage.result.assessment.reward === null, "Analysis received truth credit")
        } else yield* need((op === "direct" || op === "judge" ? outputProblem(c, stage.phase, response.choices[0].message.content) : shortFailure(response.choices[0].message.content)) === stage.error.code, "Failure not reproduced")
      }
      const final = row.status === "INVALID_OUTPUT" ? null : row.stages.at(-1).result?.execution.trace
      if (row.analysis) {
        const first = row.stages[0].result?.execution.trace
        yield* need(first && row.analysis.text === first.uncertainty && row.analysis.traceSha256 === first.traceContent.sha256, "Analysis not bound to the first-stage trace")
      }
      const assessment = row.operator === "direct" ? judge(c, row.prediction, row.certificate) : final ? assessShort(c, final.prediction, final.uncertainty) : judge(c, null, null)
      yield* need(canonical(assessment) === canonical(row.assessment) && tokens === row.tokens, "Outcome/cost differs")
      if (row.operator === "direct") {
        yield* need(row.prediction === (row.result?.execution.trace?.prediction ?? null) && row.certificate === (row.result?.execution.trace?.uncertainty ?? null), "Final direct prediction changed")
        if (row.analysis) yield* need(row.analysis.text === row.analysisResult.execution.trace.uncertainty && row.analysis.traceSha256 === row.analysisResult.execution.trace.traceContent.sha256, "Analysis handoff changed")
      } else yield* need(row.prediction === (assessment.decoded ? JSON.stringify(assessment.decoded) : null) && row.certificate === (final?.uncertainty ?? null), "Final short prediction changed")
      if (final && (row.operator !== "direct" || row.stages.length === 2)) yield* need(canonical(JSON.parse(row.stages.at(-1).result.assessment.observed)) === canonical(assessment), "Native assessment differs")
    }
    yield* need(stateHash(r, yield* rt.snapshot) === frozen.stateSha256, "Audit changed state")

})
const check = root => Effect.gen(function* () {
  const p = yield* scope(root), r = yield* runtime(), frozen = yield* json(join(root, "frozen.json")), selected = yield* json(join(root, "selection.json")), model = (yield* json(join(root, "model.json"))).id
  const rows = []
  for (const file of yield* io(() => readdir(join(root, "rows")))) rows.push(yield* json(join(root, "rows", file)))
  const expected = p.cases.flatMap(c => (c.split === "test" ? ["direct", selected.operator] : ["short", "reasoned"]).map(op => `${c.id}-${op}`))
  yield* need(selected.passed && rows.length === expected.length && new Set(rows.map(r => r.label)).size === rows.length && expected.every(label => rows.some(r => r.label === label)), "Incomplete/duplicate evaluation")
  const devRows = []
  for (const c of p.cases.filter(c => c.split !== "test")) for (const op of (p.cases.filter(x => x.split !== "test").indexOf(c) % 2 ? ["reasoned", "short"] : ["short", "reasoned"])) devRows.push(rows.find(r => r.label === `${c.id}-${op}`))
  yield* need(sha256(canonical(devRows)) === selected.developmentRowHash && select(p, devRows).operator === selected.operator, "Selection differs from frozen development evidence")
  const seen = new Set(), session = yield* inStore(r, root, rt => auditRows(root, p, r, rt, rows, model, frozen, seen), true)
  const usage = yield* ledger(root)
  yield* need(seen.size === usage.calls && [...seen].sort((a,b)=>a-b).every((id,i)=>id===i+1), "Unmatched wire calls")
  const test = rows.filter(r => r.split === "test"), baseline = test.filter(r => r.operator === "direct"), candidate = test.filter(r => r.operator === selected.operator)
  const correct = xs => xs.filter(x => x.assessment.correct).length
  const insufficient = candidate.filter(x => p.cases.find(c => c.id === x.caseId).expected.relation === "INSUFFICIENT" && x.assessment.labelCorrect).length
  const nonMissing = xs => xs.filter(x => p.cases.find(c => c.id === x.caseId).expected.relation !== "INSUFFICIENT" && x.assessment.labelCorrect).length
  const passed = correct(candidate) >= correct(baseline) + 3 && insufficient >= 6 && nonMissing(candidate) >= nonMissing(baseline) - 1
  const summary = { status: "VERIFIED_NATIVE_SHORT_JUDGMENT", selected: selected.operator, table: tableFor(rows), calls: usage.calls, tokens: usage.tokens,
    insufficient, passed, nativeWireVerified: true, frozenState: true, reads: session.reads, inference: "SINGLE_MODEL_SINGLE_SEED_PILOT_NOT_GENERAL_PERFECTION_OR_W_LEARNING" }
  yield* save(join(root, "summary.json"), summary); return summary
})
const shortFailure = text => {
  if (typeof text !== "string") return "PREDICTION_INVALID"
  const decoded = parseJson(text)
  if (Either.isLeft(decoded)) return "PREDICTION_INVALID"
  const x = decoded.right
  if (!x || typeof x !== "object" || Object.keys(x).sort().join(",") !== "prediction,uncertainty" || typeof x.prediction !== "string" || !x.prediction.length || x.prediction.length > 8192 ||
    typeof x.uncertainty !== "string" || !x.uncertainty.length || x.uncertainty.length > 8192) return "PREDICTION_INVALID"
  if (!shortOptions.includes(x.prediction)) return "PREDICTION_OUTSIDE_OPTIONS"
  return validUncertaintyFormat(x.uncertainty, "sentence_indices_v1") ? null : "PREDICTION_INVALID"
}
const main = () => Effect.gen(function* () {
  const [command, input, data] = process.argv.slice(2)
  if (!input || !["prepare", "initialize", "develop", "evaluate", "check"].includes(command)) return { usage: "prepare NEW_MANAGED_ROOT HYDRATED_DATA | initialize ROOT | develop ROOT | evaluate ROOT | check ROOT" }
  const root = resolve(input)
  if (command === "prepare") return yield* prepare(root, data)
  yield* need((yield* io(() => realpath(root))) === root, "Use physical native root")
  if (command === "initialize") return yield* initialize(root)
  if (command === "check") return yield* check(root)
  return yield* phase(root, command)
})
if (process.argv[1] && resolve(process.argv[1]) === self) Effect.runPromise(Effect.either(main())).then(r => { if (Either.isLeft(r)) throw r.left; process.stdout.write(JSON.stringify(r.right) + "\n") }).catch(e => { process.stderr.write(String(e.detail ?? e.message ?? e) + "\n"); process.exitCode = 1 })
