#!/usr/bin/env node
/** Bounded research consumer of the native execution/admission loop. No replacement learner. */
import { readFile, writeFile, mkdir, readdir, realpath, lstat, unlink, copyFile, link, chmod, mkdtemp, rename, rm } from "node:fs/promises"
import { constants } from "node:fs"
import { hostname } from "node:os"
import { resolve, join, dirname, basename, sep } from "node:path"
import { pathToFileURL, fileURLToPath } from "node:url"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { cases, protocol, canonical, sha256, features, assess, parseAction, permittedStep, summarize, allowedResources, evidenceChoices } from "./domain.mts"
import { buildCorpus } from "./corpus.mjs"
import { schema, grant, config, key, target, stepFor, seed } from "./bootstrap.mjs"
import { schedule, validateEpisode, validateProtocol, actualTokens, validateTokenBudget } from "./guards.mts"
import { controlledProtocol, projectTrainingObservations, questionWithTrainingObservations, sharedObservationArms, usesMatchedObservations } from "./matched-observations.mts"
import { evidenceDispatchContract, evidenceDispatchDirectory, inspectEvidenceDispatch, publishEvidenceIntent,
  publishEvidenceResponse, projectEvidenceResponse, recoverEvidenceResponseProjection, readEvidenceHopForReplay } from "./evidence-dispatch-journal.mjs"
import { publishCompletionRecord, readCompletionRecord, syncDirectory } from "./completion-immutable-record.mjs"
import { episodeHandoffContract, openEpisodeHandoffGate, openStudyCoordinatorGate, publishEpisodeHandoff,
  publishHandoffRow, readEpisodeHandoff, readPublishedEpisode, readWorkerHandoffRow, stageWorkerHandoffRow } from "./episode-handoff.mjs"

export const io = f => Effect.tryPromise({ try: f, catch: e => new Error(String(e)) })
export const need = (ok, message) => ok ? Effect.void : Effect.fail(new Error(message))
export const json = path => io(async () => JSON.parse(await readFile(path, "utf8")))
export const save = (path, value) => io(() => writeFile(path, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 }))
export const boundedResponseBytes = async (response, maximumBytes, overflow = "HTTP response exceeds byte limit") => {
  if (!response.body) throw new Error("Empty HTTP response")
  const reader = response.body.getReader(), chunks = []; let count = 0
  try {
    while (true) { const next = await reader.read(); if (next.done) break; count += next.value.byteLength
      if (count > maximumBytes) throw new Error(overflow)
      chunks.push(next.value)
    }
    return Buffer.concat(chunks)
  } finally { await reader.cancel(); reader.releaseLock() }
}
export const boundedJson = async (response, maximumBytes = 65536) => JSON.parse(
  new TextDecoder("utf-8", { fatal: true }).decode(await boundedResponseBytes(response, maximumBytes, "HTTP metadata response exceeds byte limit")))
export const unwrap = x => { if (Either.isLeft(x)) throw x.left; return x.right }
const self = fileURLToPath(import.meta.url), dist = resolve("src/hswm/effect-runtime/dist")
const runtimeNames = ["canonical-atom-v2-durable-runtime", "canonical-atom-v2-content-bound", "canonical-atom-v2-schema",
  "semantic-context-evidence-runtime", "semantic-context-evidence-domain", "semantic-context-traversal-example",
  "semantic-context-activation-runtime", "semantic-context-activation-domain", "semantic-context-runtime", "semantic-context-domain",
  "semantic-context-presentation-domain", "adaptive-executor", "adaptive-output-domain", "effect-posix-services"]
export const loadRuntime = () => io(async () => Object.assign({}, ...await Promise.all(runtimeNames.map(n => import(pathToFileURL(join(dist, n + ".js")).href)))))
const closurePins = async initial => {
  const paths = [...initial], seen = new Set(), pins = []
  for (let i = 0; i < paths.length; i++) {
    const path = resolve(paths[i]); if (seen.has(path)) continue; seen.add(path)
    const bytes = await readFile(path); pins.push({ path, sha256: sha256(bytes) })
    for (const m of bytes.toString().matchAll(/(?:from\s*|import\s*|import\(\s*)["'](\.[^"']+\.(?:js|mjs|mts))["']/g)) paths.push(join(dirname(path), m[1]))
  }
  return pins.sort((a, b) => a.path.localeCompare(b.path))
}
export const inventory = async directory => {
  const entries = []
  const visit = async (dir, prefix) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name), relative = join(prefix, e.name)
      if (e.isDirectory()) await visit(p, relative)
      else if (e.isFile()) entries.push({ path: relative, sha256: sha256(await readFile(p)) })
      else throw new Error("Unexpected native store entry")
    }
  }
  await visit(directory, "")
  return entries.sort((a, b) => a.path.localeCompare(b.path))
}
export const layer = (r, root, arm, readOnly = false) => {
  const s = schema(r), bytes = unwrap(r.canonicalAtomV2SchemaContentBytes(s)), content = unwrap(r.decodeCanonicalAtomV2SchemaContent(bytes)).binding.content
  return (readOnly ? r.makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer : r.makeCanonicalAtomV2DurableRuntimeFileLayer)(join(root, "stores", arm),
    "completion-evidence-study", bytes, [{ authorizationRef: grant, schemaVersion: s.schemaVersion, schemaContentSha256: content.sha256, scopes: ["isolated-study"] }])
}
export const withStore = (r, root, arm, effect, readOnly = false) => effect.pipe(Effect.provide(layer(r, root, arm, readOnly)), Effect.provide(r.NodePosixServicesLive))
const policyRows = (runtime, atoms) => Effect.gen(function* () {
  const rows = []
  for (const atom of atoms.filter(a => a.kind === "semantic_context_policy")) {
    if (atoms.some(a => a.key.atomUid === atom.key.atomUid && a.key.revisionId > atom.key.revisionId)) continue
    rows.push({ key: atom.key, content: atom.content, policy: JSON.parse(new TextDecoder().decode(yield* runtime.readContent(atom.content))) })
  }
  return rows.sort((a, b) => a.key.atomUid.localeCompare(b.key.atomUid))
})
export const policies = runtime => Effect.gen(function* () {
  return yield* policyRows(runtime, (yield* runtime.snapshot).canonical.atoms)
})
export const policyHash = rows => sha256(canonical(rows))
export const verifyNativeStorage = (root, fs) => Effect.gen(function* () {
  const directory = join(root, "storage-preflight"), source = join(directory, "immutable"), published = join(directory, "published")
  yield* io(() => mkdir(directory, { mode: 0o700 }))
  const bytes = new TextEncoder().encode("HSWM_NATIVE_STORAGE_PREFLIGHT_NOT_DURABILITY_CERTIFICATION")
  yield* fs.writeExclusive(source, bytes, { mode: 0o600, finalMode: 0o400, sync: true, operation: "completion-storage-preflight" })
  yield* fs.linkNoReplace(source, published, "completion-storage-preflight")
  yield* fs.syncDirectory(directory, "completion-storage-preflight")
  const readback = yield* fs.readRegularBounded(published, { maximumBytes: bytes.byteLength, minimumBytes: bytes.byteLength, requiredMode: 0o400, operation: "completion-storage-preflight" })
  yield* need(sha256(readback.bytes) === sha256(bytes), "Native storage preflight readback differs")
}).pipe(Effect.mapError(error => new Error(`NOT_READY_NATIVE_STORAGE: ${error.code ?? error.reason ?? "FAILED"}: ${error.detail ?? error.message ?? String(error)}`)))
const readArchivedStudyCorpus = input => Effect.gen(function* () {
  const root = yield* io(() => realpath(input))
  const planPath = join(root, "plan.json")
  const bytes = yield* io(() => readFile(planPath))
  const plan = JSON.parse(bytes.toString("utf8"))
  const access = yield* json(join(root, "access.json"))
  const digest = sha256(bytes)
  yield* io(async () => validateProtocol(plan))
  yield* need(plan.contract === protocol.contract && plan.root === root && access.planSha256 === digest,
    "Controlled study requires the exact archived v3 plan")
  yield* need(Array.isArray(plan.sources) && Array.isArray(plan.nodes) &&
    plan.sources.every(source => plan.nodes.some(node => node.id === source.id && sha256(node.source) === source.sourceSha256)),
    "Archived public excerpts differ from the source manifest")
  return { sources: plan.sources, nodes: plan.nodes, pins: [{ path: planPath, sha256: digest }], sourceStudyPlanSha256: digest }
})
const prepare = (root, sourceInput, model = "UNIQUE_REGISTERED_MODEL", profile = protocol) => Effect.gen(function* () {
  const artifacts = process.env.STORAGE_ARTIFACT_DIR
  yield* need(!!artifacts, "Prepare requires the managed runner's durable artifact directory")
  const physicalArtifacts = yield* io(() => realpath(artifacts)), physicalParent = yield* io(() => realpath(dirname(root)))
  yield* need(physicalParent === physicalArtifacts, "New study root must be an immediate child of this managed artifact directory")
  root = join(physicalParent, root.split("/").at(-1))
  const controlled = profile.contract === controlledProtocol.contract
  const usl = controlled ? null : yield* io(() => realpath(sourceInput))
  const corpus = usl === null ? yield* readArchivedStudyCorpus(sourceInput) : yield* io(() => buildCorpus(usl))
  const pins = yield* io(() => closurePins([self, join(dirname(self), "check.mjs"), ...runtimeNames.map(n => join(dist, n + ".js")),
    ...(usl === null ? [] : [join(usl, "dist/src/language/compiler.js"), join(usl, "dist/src/language/navigation.js")])]))
  pins.push(...corpus.pins)
  for (const path of ["src/hswm/effect-runtime/package-lock.json", ...(usl === null ? [] : [join(usl, "package-lock.json")])])
    pins.push({ path: resolve(path), sha256: sha256(yield* io(() => readFile(path))) })
  const createdAt = new Date().toISOString(), expiresAt = new Date(Date.now() + profile.durationMs).toISOString()
  yield* io(() => mkdir(root, { mode: 0o700 }))
  for (const dir of ["stores", "rows", "wire", "attempts", evidenceDispatchDirectory]) {
    yield* io(() => mkdir(join(root, dir), { mode: 0o700 }))
  }
  yield* io(() => syncDirectory(root))
  yield* verifyNativeStorage(root, (yield* loadRuntime()).NodePosixFileSystem)
  yield* save(join(root, "plan.json"), { ...profile, root, createdAt, expiresAt, model, uslRoot: usl, cases, schedule: schedule(), ...corpus, pins,
    dispatchJournal: evidenceDispatchContract,
    nodeVersion: process.version, checkpoint: "NOT_ATTESTED", programLearning: false })
  yield* save(join(root, "access.json"), { planSha256: sha256(yield* io(() => readFile(join(root, "plan.json")))),
    approvalBasis: controlled ? "REQUIRED_FOR_TRAINING_FEEDBACK_IN_MODEL_INPUT" : "CURRENT_USER_REQUEST",
    recipient: "designated gj3447 HSWM maintainer (current task)", visibility: "LOCAL_ONLY", revoked: controlled, expiresAt,
    purpose: "Bounded source-verdict consumer, native W update and fresh-process comparison",
    mappings: [{ resource: "urn:hswm:completion-evidence-study", workspace: "selected-hswm-project", representation: root, capability: "ISOLATED_NATIVE_STATE" },
      ...(usl === null
        ? [{ resource: "urn:hswm:archived-v3-plan", workspace: "existing-managed-artifact", representation: corpus.pins[0].path, capability: "PUBLIC_EXCERPTS_AND_MAP_READ_ONLY" }]
        : [{ resource: "urn:usl:context-sdk", workspace: "selected-usl-checkout", representation: usl, capability: "PINNED_OFFLINE_CONTEXT_FUNCTIONS" }]),
      { resource: "urn:hswm:existing-model", workspace: "existing-loopback", representation: protocol.transport, capability: "ONE_MODELS_GET_AND_AT_MOST_108_TOKENIZE_AND_COMPLETIONS" }],
    transmitted: ["public pinned source excerpts", "local source directory and USL role map", "authored operators", "current question", "native content identities",
      ...(controlled ? ["past TRAIN questions, source step, operator, observed action and binary external reward"] : [])],
    excluded: ["gold labels", "split names", "reference phrases", "private paths", "credentials", ...(controlled ? ["evaluation scores", "raw past responses"] : ["previous scores"])],
    revocation: "Set revoked:true. Every call rechecks expiry, pins, plan and this record. Refusal never renews automatically." })
  return { status: controlled ? "PREPARED_PENDING_FEEDBACK_DISCLOSURE" : "PREPARED", root, maximumCalls: profile.maximumCalls, expiresAt }
})
export const scope = root => Effect.gen(function* () {
  const p = yield* json(join(root, "plan.json")), a = yield* json(join(root, "access.json"))
  yield* io(async () => validateProtocol(p))
  yield* need(p.dispatchJournal === undefined || p.dispatchJournal === evidenceDispatchContract, "Unknown evidence dispatch journal contract")
  yield* need(p.root === root && a.revoked === false && Date.now() < Date.parse(a.expiresAt) && a.expiresAt === p.expiresAt &&
    a.planSha256 === sha256(yield* io(() => readFile(join(root, "plan.json")))), "NOT_READY: scope changed, expired or revoked")
  if (p.contract === controlledProtocol.contract)
    yield* need(typeof a.approvalBasis === "string" && a.approvalBasis.trim().length > 0 &&
      a.approvalBasis !== "REQUIRED_FOR_TRAINING_FEEDBACK_IN_MODEL_INPUT", "NOT_READY: training-feedback disclosure approval is missing")
  yield* need(Array.isArray(p.pins) && p.pins.length > 0 && new Set(p.pins.map(pin => pin.path)).size === p.pins.length, "Missing/duplicate implementation pins")
  for (const pin of p.pins) yield* need(sha256(yield* io(() => readFile(pin.path))) === pin.sha256, `NOT_READY: pinned bytes changed: ${pin.path}`)
  return p
})
const dispatchRegistration = (root, registered) => io(async () => {
  const raw = await readFile(join(root, "plan.json"))
  const plan = JSON.parse(raw)
  validateProtocol(plan)
  if (plan.root !== root || (registered !== undefined && canonical(plan) !== canonical(registered))) throw new Error("Dispatch plan binding changed")
  const planSha256 = sha256(raw)
  const access = JSON.parse(await readFile(join(root, "access.json")))
  if (access.planSha256 !== planSha256) throw new Error("Dispatch plan digest differs from its registered access record")
  return { plan, planSha256 }
})
const dispatchSnapshot = (root, registered) => dispatchRegistration(root, registered).pipe(
  Effect.flatMap(({ plan, planSha256 }) => io(() => inspectEvidenceDispatch(root, plan, planSha256))))

export const ledger = (root, registered) => Effect.gen(function* () {
  const names = yield* io(() => readdir(join(root, "wire"))), requests = names.filter(n => /^\d+-request.json$/.test(n)), responses = names.filter(n => /^\d+-response.json$/.test(n))
  yield* need(requests.length === responses.length && requests.map(n => Number(n.split("-")[0])).sort((a,b) => a-b).every((n,i) => n === i+1) &&
    requests.every(n => responses.includes(n.replace("request", "response"))), "Unresolved/misaligned previous provider call; no automatic retry")
  let tokens = 0
  for (const name of responses) { const reply = yield* json(join(root, "wire", name)); tokens += yield* io(async () => actualTokens(reply.response)) }
  if (registered?.dispatchJournal === evidenceDispatchContract) {
    const recorded = yield* dispatchSnapshot(root, registered)
    yield* need(recorded.unresolved === null && recorded.budgetProblem === null && recorded.pending === 0 &&
      recorded.completed.length === requests.length && recorded.observedTokens === tokens,
    "Durable dispatch evidence differs from the completed wire prefix; no automatic retry")
    yield* Effect.forEach(recorded.completed, row => Effect.gen(function* () {
      const { ordinal } = row
      const requestBody = yield* io(() => readFile(join(root, "wire", `${ordinal}-request.body`)))
      const responseBody = yield* io(() => readFile(join(root, "wire", `${ordinal}-response.body`)))
      const response = yield* json(join(root, "wire", `${ordinal}-response.json`))
      yield* need(sha256(requestBody) === row.requestSha256 && sha256(responseBody) === row.responseSha256 &&
        response.label === row.episode.label && response.arm === row.episode.arm && response.caseId === row.episode.caseId &&
        (row.elapsedMs === null || response.elapsedMs === row.elapsedMs) &&
        canonical(response.response) === canonical(JSON.parse(responseBody)), "Completed wire bytes differ from the durable dispatch evidence")
    }), { discard: true })
  }
  return { calls: requests.length, tokens }
})
export const claimEpisode = (root, episode) => Effect.gen(function* () {
  yield* io(async () => validateEpisode(episode))
  // An exclusive claim precedes all model calls and canonical writes. An opened episode retains it on failure.
  yield* save(join(root, "worker.lock"), { ...episode, pid: process.pid })
  yield* Effect.gen(function* () {
    const names = yield* io(() => readdir(join(root, "rows"))), order = schedule()
    yield* need(names.length < order.length &&
      order.slice(0, names.length).every(e => names.includes(`${e.label}.json`)) && order[names.length]?.label === episode.label,
      "Duplicate/out-of-order episode")
    yield* save(join(root, "attempts", `${episode.label}.json`), { ...episode, pid: process.pid })
  }).pipe(Effect.catchAll(error => releaseEpisode(root, episode.label).pipe(Effect.zipRight(Effect.fail(error)))))
})
export const releaseEpisode = (root, label) => Effect.gen(function* () {
  const held = yield* json(join(root, "worker.lock"))
  yield* need(held.label === label && held.pid === process.pid, "Worker lock owner mismatch")
  yield* io(() => unlink(join(root, "worker.lock")))
})
export const measuredHttp = (root, p, r, selectedModel, episode, wireIds) => {
  const { arm, caseId, label } = episode
  return { postJson: (request, checkpoint) => Effect.gen(function* () {
      yield* scope(root)
      const used = yield* ledger(root, p), number = used.calls + 1
      yield* need(number <= p.maximumCalls && used.tokens < p.maximumTotalTokens, "Provider budget exhausted")
      const wire = JSON.parse(new TextDecoder().decode(request.body))
      yield* need(request.url === p.transport + "/chat/completions" && wire.model === selectedModel.id && wire.max_tokens === p.maxTokens, "Provider cell/transport differs from frozen registration")
      const tokenized = yield* io(async () => {
        const response = await fetch("http://127.0.0.1:18801/tokenize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: wire.model, messages: wire.messages }), signal: AbortSignal.timeout(10000) })
        if (!response.ok) throw new Error(`Tokenizer ${response.status}`)
        return boundedJson(response)
      })
      yield* save(join(root, "wire", `${number}-tokens.json`), tokenized)
      yield* io(async () => validateTokenBudget(tokenized, used.tokens, wire.max_tokens))
      // Tokenization is an external wait: expiry/revocation can change while it is in flight.
      yield* scope(root)
      yield* save(join(root, "wire", `${number}-request.json`), wire)
      yield* io(() => writeFile(join(root, "wire", `${number}-request.body`), request.body, { flag: "wx", mode: 0o600 }))
      const durable = p.dispatchJournal === evidenceDispatchContract
      const dispatch = durable ? { ordinal: number, episode, planSha256: yield* io(async () => {
        const raw = await readFile(join(root, "plan.json"))
        if (canonical(JSON.parse(raw)) !== canonical(p)) throw new Error("Dispatch plan changed before intent")
        return sha256(raw)
      }) } : null
      const requestSha256 = dispatch === null ? null :
        yield* io(() => publishEvidenceIntent(root, dispatch, request.body, tokenized, used.tokens, checkpoint))
      if (dispatch !== null) {
        yield* need(canonical(yield* scope(root)) === canonical(p), "Dispatch plan changed after intent")
      }
      const start = performance.now(), response = yield* r.NativeAdaptiveHttpClient.postJson({ ...request, timeoutMs: 60000 })
      const elapsedMs = performance.now() - start
      if (dispatch !== null) {
        yield* io(() => publishEvidenceResponse(root, dispatch, requestSha256, response, elapsedMs))
        yield* io(() => projectEvidenceResponse(root, { ordinal: number, episode, elapsedMs }, response))
      } else {
        yield* io(() => writeFile(join(root, "wire", `${number}-response.body`), response, { flag: "wx", mode: 0o600 }))
      }
      const reply = JSON.parse(new TextDecoder().decode(response))
      if (dispatch === null) yield* save(join(root, "wire", `${number}-response.json`), { arm, caseId, label, elapsedMs: performance.now() - start, response: reply })
      wireIds.push(number)
      const cost = yield* io(async () => actualTokens(reply))
      yield* need(used.tokens + cost <= p.maximumTotalTokens, "Exceeded actual provider cost; stop")
      return response
    }).pipe(Effect.tapError(error => save(join(root, `failure-transport-${label}.json`), {
      at: new Date().toISOString(), arm, caseId, label, phase: "TOKENIZER_OR_MEASURED_TRANSPORT",
      detail: String(error.detail ?? error.message ?? error).slice(0, 2048)
    }).pipe(Effect.catchAll(() => Effect.void))),
      Effect.mapError(e => new r.AdaptiveExecutorError({ code: "HTTP_FAILED", detail: String(e) }))) }
}
const matchedObservationMedia = "application/vnd.hswm.matched-train-observations-v1+json"
export const readMatchedObservations = (runtime, content) => Effect.gen(function* () {
  yield* need(content?.mediaType === matchedObservationMedia, "Missing matched TRAIN observation descriptor")
  const bytes = yield* runtime.readContent(content)
  yield* need(sha256(bytes) === content.sha256, "Matched TRAIN observations differ from the immutable content")
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
})
export const matchedStudyQuestion = (runtime, originalQuestion, content) => Effect.gen(function* () {
  const observations = yield* readMatchedObservations(runtime, content)
  return yield* io(async () => questionWithTrainingObservations(originalQuestion, observations))
})
const registeredEpisodeQuestion = (runtime, root, p, c, arm) => Effect.gen(function* () {
  if (!usesMatchedObservations(p, arm, c.split)) return c.question
  const pre = yield* json(join(root, "pre-evaluation.json"))
  return yield* matchedStudyQuestion(runtime, c.question, pre.matchedObservationContent)
})
const traversalInput = (p, c, question, mode, cell) => ({
  entry: key("step:root"), question, mode, cell, allowedResources: allowedResources(c),
  maximumHops: p.maximumHops, maximumEvidenceBytes: p.maximumEvidenceBytes, maximumWireBytes: p.maximumWireBytes
})
const traversalFeatures = (r, c) => (plan, step) => Effect.gen(function* () {
  yield* need(permittedStep(c, step.resource), "HOLDOUT_SOURCE_LEAK: refused before provider input and W feedback")
  return { encoderRevision: config.encoderRevision, eventSha256: r.contextHash(plan.spec.event),
    values: features(c.question, JSON.parse(plan.spec.event).hop, step.edges.length) }
})

export const episodeSummary = row => ({
  caseId: row.caseId, arm: row.arm, label: row.label, correct: row.correct, status: row.status,
  withheld: row.result.withheld ?? null, calls: row.calls, tokens: row.tokens,
  policyBefore: row.policyBefore, policyAfter: row.policyAfter
})

const previewTraversalEntry = (r, runtime, request, encodeFeatures, policyKey) => Effect.gen(function* () {
  // Stop at the native first-hop feature boundary, before request staging or execution.
  const stop = new Error("First native AUDIT activation observed")
  const unexpected = () => { throw new Error("Entry preview proceeded past the feature boundary") }
  let entry
  yield* need(request.mode === "AUDIT", "Entry preview requires EXPLOIT mode")
  const result = yield* Effect.either(r.executeEvidenceTraversal(runtime, request, {
    http: { postJson: unexpected }, admit: unexpected, target: unexpected, evaluate: unexpected,
    features: (plan, step) => Effect.gen(function* () {
      yield* need(JSON.parse(plan.spec.event).hop === 0 && policyKey?.atomUid === step.policyUid, "Unexpected native first hop or policy")
      const features = yield* encodeFeatures(plan, step)
      const selection = yield* r.selectContextActivation(runtime, plan, { policyKey, features, mode: "EXPLOIT" })
      const event = JSON.parse(plan.spec.event)
      entry = { event: plan.spec.event, selection, allowedResources: event.allowedResources ?? null }
      return yield* Effect.fail(stop)
    })
  }))
  if (Either.isLeft(result) && result.left !== stop) return yield* Effect.fail(result.left)
  yield* need(Either.isLeft(result) && !!entry, "No native first-hop activation reached")
  return entry
})

export const matchedEntryContrast = (r, root, p, content, snapshots) => Effect.gen(function* () {
  const evaluation = p.cases.filter(c => c.split === "test")
  const byArm = {}
  for (const arm of sharedObservationArms) {
    byArm[arm] = yield* withStore(r, root, arm, Effect.gen(function* () {
      const runtime = yield* r.CanonicalAtomV2DurableRuntime
      const policyKey = snapshots[arm].find(row => row.key.atomUid === "policy:root")?.key
      return yield* Effect.forEach(evaluation, c => Effect.gen(function* () {
        const question = yield* matchedStudyQuestion(runtime, c.question, content)
        return yield* previewTraversalEntry(r, runtime, traversalInput(p, c, question, "AUDIT", {}), traversalFeatures(r, c), policyKey)
      }))
    }), true)
  }
  const rows = []
  for (const [index, c] of evaluation.entries()) {
    const reference = byArm.observations[index]
    const arms = {}
    for (const arm of sharedObservationArms) {
      const { event, selection } = byArm[arm][index]
      yield* need(event === reference.event && canonical(selection.features) === canonical(reference.selection.features),
        "Matched AUDIT entry has different native input")
      const { candidateId, policyKey, policyContent, policySha256 } = selection
      arms[arm] = { candidateId, policyKey, policyContent, policySha256 }
    }
    rows.push({ caseId: c.id, features: reference.selection.features, arms,
      scopeBound: canonical(reference.allowedResources) === canonical(allowedResources(c)),
      operatorChanged: arms.observations.candidateId !== arms.learned.candidateId })
  }
  return { observationSha256: content.sha256, rows, firstOperatorChanges: rows.filter(row => row.operatorChanged).length }
})

const evaluateEpisode = (p, c, sources) => execution => Effect.sync(() => {
  const judged = assess(c, execution.selection.policyKey.atomUid.slice("policy:".length), parseAction(execution.trace?.prediction ?? ""), sources)
  return { reward: Number(judged.correct), observed: JSON.stringify({ caseId: c.id, ...judged }), source: p.evaluator, continue: true }
})

const continuationContract = "hswm-evidence-worker-continuation/v1"
const continuationDirectory = root => join(root, "worker-continuations")
const previousDispatch = entry => ({ ordinal: entry.ordinal, worker: entry.worker,
  checkpointSha256: entry.checkpoint.sha256, responseSha256: entry.responseSha256 })

const witnessContinuation = async (root, episode, planSha256, originalPid, entry) => {
  const directory = continuationDirectory(root)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const info = await lstat(directory)
  if (!info.isDirectory() || (info.mode & 0o077)) throw new Error("Continuation witness directory must be private")
  await syncDirectory(root)
  await publishCompletionRecord(directory, `${process.pid}.json`, { contract: continuationContract, episode,
    planSha256, originalPid, worker: { host: hostname(), pid: process.pid }, previous: previousDispatch(entry) })
}

const proveContinuationWorker = (root, entry, completed, planSha256, originalPid) => Effect.gen(function* () {
  let current = entry
  while (current.worker.pid !== originalPid) {
    const witness = yield* io(async () => {
      const directory = continuationDirectory(root), info = await lstat(directory)
      if (!info.isDirectory() || (info.mode & 0o077)) throw new Error("Continuation witness directory must be private")
      return readCompletionRecord(join(directory, `${current.worker.pid}.json`))
    })
    const prior = completed.find(row => row.ordinal === witness.previous?.ordinal)
    yield* need(witness.contract === continuationContract && witness.planSha256 === planSha256 &&
      witness.originalPid === originalPid && canonical(witness.episode) === canonical(entry.episode) &&
      canonical(witness.worker) === canonical(current.worker) && current.worker.host === hostname() &&
      prior?.checkpoint && prior.worker?.host === hostname() && prior.ordinal < current.ordinal &&
      canonical(prior.episode) === canonical(entry.episode) && canonical(previousDispatch(prior)) === canonical(witness.previous),
    "Dispatch worker is missing an exact continuation from the original attempt")
    current = prior
  }
})

const stoppedArchive = (root, p, ordinal) => Effect.gen(function* () {
  const { planSha256 } = yield* dispatchRegistration(root, p)
  const { entry, response, completed } = yield* io(() => readEvidenceHopForReplay(root, p, planSha256, ordinal))
  const { episode, worker } = entry
  const { pid, ...held } = yield* json(join(root, "worker.lock"))
  yield* need(worker.host === hostname() && Number.isSafeInteger(pid) && pid > 1 && canonical(held) === canonical(episode) &&
    canonical(yield* json(join(root, "attempts", `${episode.label}.json`))) === canonical({ ...episode, pid }),
  "Archived hop must belong to the native attempt on this host")
  yield* proveContinuationWorker(root, entry, completed, planSha256, pid)
  const gone = yield* io(async () => {
    try { process.kill(worker.pid, 0); return false } catch (error) { if (error.code === "ESRCH") return true; throw error }
  })
  yield* need(gone, "Archived dispatch worker is still running")
  return { entry, response, planSha256, pid }
})

const replayProofName = (ordinal, outcomeSha256) => `${ordinal}-${outcomeSha256}.json`
const auditReplayProofName = ordinal => ordinal + "-audit.json"
const writeReplayProof = (root, entry, planSha256, prepared, name) => io(async () => {
  const directory = join(root, "replay-proofs")
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const info = await lstat(directory)
  if (!info.isDirectory() || info.mode & 0o077) throw new Error("Replay proof directory must be private")
  await syncDirectory(root)
  const proof = { contract: "hswm-evidence-replay-proof/v1", planSha256, ordinal: entry.ordinal,
    checkpoint: entry.checkpoint, responseSha256: entry.responseSha256, ...prepared }
  if (Buffer.byteLength(JSON.stringify(proof)) > 2097152) throw new Error("Replay proof exceeds the archive record limit")
  await publishCompletionRecord(directory, name ?? replayProofName(entry.ordinal, prepared.proposal.outcomeContent.sha256), proof)
})

// Preserve the original activation, evaluator result and proposal before the
// owner commit so a stopped worker's already-admitted successor can close.
const preserveWorkerTrainingProof = (root, p, episode, ordinal, prepared) => Effect.gen(function* () {
  const { planSha256 } = yield* dispatchRegistration(root, p)
  const { entry } = yield* io(() => readEvidenceHopForReplay(root, p, planSha256, ordinal))
  const observed = prepared.execution.trace?.transport
  yield* need(entry.worker.host === hostname() && entry.worker.pid === process.pid &&
    canonical(entry.episode) === canonical(episode) &&
    observed?.request?.sha256 === entry.requestSha256 && observed?.response?.sha256 === entry.responseSha256,
  "Pending TRAIN proof differs from the worker's settled dispatch")
  yield* writeReplayProof(root, entry, planSha256, { ...prepared, origin: "WORKER" })
})

const replayArchivedHop = (root, ordinal) => Effect.gen(function* () {
  const p = yield* scope(root)
  const { entry, response, planSha256 } = yield* stoppedArchive(root, p, ordinal)
  const { episode } = entry
  const r = yield* loadRuntime()
  const c = p.cases.find(candidate => candidate.id === episode.caseId)
  const sources = Object.fromEntries(p.nodes.map(node => [node.id, node.source]))
  return yield* withStore(r, root, episode.arm, Effect.gen(function* () {
    const runtime = yield* r.CanonicalAtomV2DurableRuntime
    const replay = yield* r.replayArchivedEvidenceHop(runtime, entry.checkpoint, {
      requestSha256: entry.requestSha256, response, mode: episode.mode
    }, {
      target: key => target(key.atomUid, key.revisionId + 1), evaluate: evaluateEpisode(p, c, sources),
      beforeAdmit: prepared => writeReplayProof(root, entry, planSha256, prepared),
      admit: proposal => Effect.gen(function* () {
        yield* need(canonical(yield* scope(root)) === canonical(p), "Replay registration changed before native admission")
        return yield* runtime.submit(proposal.candidate)
      })
    })
    return { status: "ARCHIVED_HOP_REPLAYED", ordinal, episode, stepKey: replay.stepKey,
      prior: replay.prior, trace: replay.result.execution.trace?.traceContent ?? null, policyAfter: replay.result.readback?.atom.key ?? null,
      score: replay.result.assessment.reward, providerCalls: 0 }
  }))
})

// Replay creates a new trace ID. Keep the first verified replay so another
// finalizer can publish the same row after a crash without another transport.
const auditFinalHop = (root, r, runtime, p, c, entry, response, planSha256) => Effect.gen(function* () {
  const name = auditReplayProofName(entry.ordinal)
  const directory = join(root, "replay-proofs")
  const previous = yield* io(async () => {
    try {
      const info = await lstat(directory)
      if (!info.isDirectory() || (info.mode & 0o077)) throw new Error("Replay proof directory must be private")
      return await readCompletionRecord(join(directory, name))
    } catch (error) { if (error.code === "ENOENT") return null; throw error }
  })
  const head = yield* runtime.snapshot
  if (previous !== null) {
    yield* need(previous.contract === "hswm-evidence-replay-proof/v1" &&
      previous.planSha256 === planSha256 && previous.ordinal === entry.ordinal &&
      canonical(previous.checkpoint) === canonical(entry.checkpoint) && previous.responseSha256 === entry.responseSha256 &&
      previous.headSha256 === head.journalHead.sha256 &&
      previous.result?.status === "AUDITED" && previous.result.proposal === null && previous.result.readback === null,
    "Saved AUDIT replay differs from the exact archived response or native head")
    yield* io(() => syncDirectory(directory))
    return previous.result
  }
  const sources = Object.fromEntries(p.nodes.map(node => [node.id, node.source]))
  const { result } = yield* r.replayArchivedEvidenceHop(runtime, entry.checkpoint, {
    requestSha256: entry.requestSha256, response, mode: "AUDIT"
  }, {
    target: key => target(key.atomUid, key.revisionId + 1), evaluate: evaluateEpisode(p, c, sources),
    admit: () => Effect.fail(new Error("AUDIT attempted canonical admission"))
  })
  yield* need(result.status === "AUDITED" && result.proposal === null && result.readback === null &&
    (yield* runtime.snapshot).journalHead.sha256 === head.journalHead.sha256, "AUDIT replay changed the native head")
  yield* writeReplayProof(root, entry, planSha256, { headSha256: head.journalHead.sha256, result }, name)
  return result
})

const terminalStatus = (decision, rejection, proceed, exhausted) => {
  if (rejection !== null) return rejection === "RESOURCE_OUTSIDE_SCOPE" ? "HELD" : "INVALID_ACTION"
  if (!proceed) return "HELD"
  if (decision?.action === "ANSWER") return "ANSWERED"
  if (decision?.action === "ABSTAIN") return "ABSTAINED"
  return decision?.action === "FOLLOW" && exhausted ? "HOP_BUDGET" : null
}

const digest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value)
const readWorkerClaim = root => io(async () => {
  try { return JSON.parse(await readFile(join(root, "worker.lock"))) }
  catch (error) { if (error.code === "ENOENT") return null; throw error }
})

const finishPublishedHandoff = (root, p, handoff, bytes, verifiedHere) => Effect.gen(function* () {
  yield* need(sha256(bytes) === handoff.rowSha256, "Published episode row differs from the handoff digest")
  const row = JSON.parse(bytes), { episode, worker, ordinal } = handoff
  yield* need(canonical({ arm: row.arm, caseId: row.caseId, label: row.label, mode: row.mode }) === canonical(episode) &&
    row.pid === worker.pid && row.wireIds?.at(-1) === ordinal && policyHash(row.before) === row.policyBefore &&
    policyHash(row.after) === row.policyAfter, "Published episode is not the recorded handoff row")
  const expected = { ...episode, pid: worker.pid }
  const current = yield* readWorkerClaim(root)
  if (canonical(current) !== canonical(expected)) {
    return { ...episodeSummary(row), workerClaimReleased: false, alreadyFinalized: true, providerCalls: 0 }
  }
  if (!verifiedHere) {
    const { entry, pid } = yield* stoppedArchive(root, p, ordinal)
    yield* need(pid === worker.pid && canonical(entry.checkpoint) === canonical(handoff.checkpoint), "Stopped dispatch differs from the handoff")
    const r = yield* loadRuntime()
    const { verifyRecoveredEpisode } = yield* io(() => import("./check.mjs"))
    const c = p.cases.find(candidate => candidate.id === episode.caseId)
    const frozen = yield* ledger(root, p)
    yield* need(frozen.calls === ordinal, "Wire ledger advanced past the held episode")
    yield* verifyRecoveredEpisode({ root, r, p, row, c, tokensBefore: frozen.tokens - row.tokens })
    const head = yield* withStore(r, root, episode.arm, Effect.flatMap(r.CanonicalAtomV2DurableRuntime, runtime => runtime.snapshot), true)
    yield* need(head.journalHead.sha256 === handoff.headSha256 && head.canonical.revision === row.afterRevision,
      "Native head differs from the stored episode handoff")
  }
  yield* io(() => syncDirectory(join(root, "rows")))
  yield* need(canonical(yield* scope(root)) === canonical(p) &&
    canonical(yield* readWorkerClaim(root)) === canonical(expected) &&
    sha256(yield* io(() => readPublishedEpisode(root, episode.label))) === handoff.rowSha256,
  "Episode registration, claim or published row changed before release")
  yield* io(() => unlink(join(root, "worker.lock")))
  yield* io(() => syncDirectory(root))
  return { ...episodeSummary(row), workerClaimReleased: true, alreadyFinalized: false, providerCalls: 0 }
})

const completedWorkerHandoff = (entry, planSha256, headSha256, bytes, pid = entry.worker.pid) => ({
  contract: episodeHandoffContract, origin: "WORKER", planSha256, ordinal: entry.ordinal, episode: entry.episode,
  worker: { host: entry.worker.host, pid }, checkpoint: entry.checkpoint, headSha256, rowSha256: sha256(bytes),
})

const saveWorkerHandoff = (root, p, episode, row, headSha256) => Effect.acquireUseRelease(
  io(() => openEpisodeHandoffGate(root)), () => Effect.gen(function* () {
    const { planSha256 } = yield* dispatchRegistration(root, p)
    const dispatch = yield* dispatchSnapshot(root, p)
    const ordinal = row.wireIds.at(-1), entry = dispatch.completed.at(-1)
    yield* need(dispatch.unresolved === null && dispatch.budgetProblem === null && dispatch.pending === 0 &&
      entry?.ordinal === ordinal && canonical(entry.episode) === canonical(episode) &&
      entry.checkpoint !== undefined && entry.worker?.host === hostname() && entry.worker.pid === process.pid &&
      canonical(yield* readWorkerClaim(root)) === canonical({ ...episode, pid: process.pid }),
    "Completed worker row differs from the registered settled dispatch")
    const bytes = Buffer.from(JSON.stringify(row))
    const handoff = completedWorkerHandoff(entry, planSha256, headSha256, bytes)
    yield* io(() => stageWorkerHandoffRow(root, ordinal, row, bytes))
    yield* io(() => publishEpisodeHandoff(root, handoff))
    yield* io(() => publishHandoffRow(root, ordinal, episode.label, row, bytes, handoff.origin))
    yield* releaseEpisode(root, episode.label)
    yield* io(() => syncDirectory(root))
  }), handle => io(() => handle.close()).pipe(Effect.orDie))

const finishStagedWorkerHandoff = (root, p, r, c, entry, planSha256, pid, existing, bytes, wireIds, tokens, tokensBefore) =>
  Effect.gen(function* () {
    const row = JSON.parse(bytes)
    const episode = { arm: row.arm, caseId: row.caseId, label: row.label, mode: row.mode }
    yield* need(canonical(episode) === canonical(entry.episode) && row.pid === pid &&
      canonical(row.wireIds) === canonical(wireIds) && row.tokens === tokens, "Staged worker row differs from its settled dispatch")
    const { verifyRecoveredEpisode } = yield* io(() => import("./check.mjs"))
    yield* verifyRecoveredEpisode({ root, r, p, row, c, tokensBefore })
    const head = yield* withStore(r, root, episode.arm, Effect.flatMap(r.CanonicalAtomV2DurableRuntime, runtime => runtime.snapshot), true)
    const handoff = completedWorkerHandoff(entry, planSha256, head.journalHead.sha256, bytes, pid)
    yield* need(head.canonical.revision === row.afterRevision && (existing === null || canonical(existing) === canonical(handoff)),
      "Staged worker row differs from its native head or saved handoff")
    yield* need(canonical(yield* scope(root)) === canonical(p) &&
      canonical(yield* readWorkerClaim(root)) === canonical({ ...episode, pid: row.pid }),
    "Episode claim changed before staged worker publication")
    if (existing === null) yield* io(() => publishEpisodeHandoff(root, handoff))
    yield* io(() => publishHandoffRow(root, entry.ordinal, episode.label, row, bytes, handoff.origin))
    const stored = yield* io(() => readPublishedEpisode(root, episode.label))
    yield* need(stored !== null, "Completed worker row did not become visible")
    return yield* finishPublishedHandoff(root, p, handoff, stored, true)
  })

const episodePorts = (r, root, p, runtime, episode, c, sources, selectedModel, wireIds) => {
  const http = measuredHttp(root, p, r, selectedModel, episode, wireIds)
  return {
    http, ...(p.dispatchJournal === evidenceDispatchContract ? {
      checkpointedHttp: http.postJson,
      ...(episode.mode === "TRAIN" ? { beforeAdmit: prepared => preserveWorkerTrainingProof(root, p, episode, wireIds.at(-1), prepared) } : {}),
    } : {}),
    admit: proposal => runtime.submit(proposal.candidate), target: key => target(key.atomUid, key.revisionId + 1),
    predictionOptions: (_plan, step) => io(async () => evidenceChoices(step, sources, allowedResources(c))),
    features: traversalFeatures(r, c), evaluate: evaluateEpisode(p, c, sources),
  }
}

const continueHeldEvidence = (r, root, p, runtime, c, entry, planSha256, pid, question, hops, priorWireIds) => Effect.gen(function* () {
  const episode = entry.episode, wireIds = priorWireIds.slice()
  const selectedModel = yield* json(join(root, "model.json"))
  const sources = Object.fromEntries(p.nodes.map(n => [n.id, n.source]))
  const ports = episodePorts(r, root, p, runtime, episode, c, sources, selectedModel, wireIds)
  const lease = { written: false }
  const checkpointedHttp = (call, checkpoint) => Effect.gen(function* () {
    if (!lease.written) {
      yield* need(canonical(yield* scope(root)) === canonical(p) &&
        canonical(yield* readWorkerClaim(root)) === canonical({ ...episode, pid }),
      "Continuation authorization or original claim changed before dispatch")
      yield* io(() => witnessContinuation(root, episode, planSha256, pid, entry))
      lease.written = true
    }
  }).pipe(Effect.mapError(error => new r.AdaptiveExecutorError({ code: "HTTP_FAILED", detail: String(error) })),
    Effect.zipRight(ports.checkpointedHttp(call, checkpoint)))
  const input = traversalInput(p, c, question, episode.mode, { base_url: p.transport, model: selectedModel.id, max_tokens: p.maxTokens })
  const result = yield* r.executeEvidenceTraversal(runtime, input, { ...ports, checkpointedHttp },
    { checkpoint: entry.checkpoint, responseSha256: entry.responseSha256, hops })
  const snapshot = yield* dispatchSnapshot(root, p)
  const complete = snapshot.completed.filter(row => row.episode.label === episode.label)
  const last = complete.at(-1)
  const pendingCalls = wireIds.length - priorWireIds.length
  yield* need(snapshot.unresolved === null && snapshot.budgetProblem === null && snapshot.pending === 0 &&
    last?.ordinal === wireIds.at(-1) && canonical(wireIds) === canonical(complete.map(row => row.ordinal)) &&
    result.wireBytes === complete.reduce((sum, row) => sum + row.requestBytes, 0) &&
    (pendingCalls === 0 ? last.worker.pid === entry.worker.pid : last.worker.pid === process.pid),
  "Continued episode does not match its exact settled dispatch and cumulative usage")
  return { result, wireIds, tokens: complete.reduce((sum, row) => sum + row.tokens, 0), entry: last, pendingCalls }
})

const finalizeHeldEpisode = (root, p, ordinal, resume = false) => Effect.gen(function* () {
  const { planSha256: registeredPlan } = yield* dispatchRegistration(root, p)
  const existing = yield* io(() => readEpisodeHandoff(root, ordinal))
  if (existing !== null) {
    yield* io(async () => validateEpisode(existing.episode))
    yield* need(existing.contract === episodeHandoffContract && existing.planSha256 === registeredPlan &&
      existing.ordinal === ordinal && (existing.origin === undefined || existing.origin === "WORKER") &&
      existing.worker?.host === hostname() &&
      Number.isSafeInteger(existing.worker?.pid) && existing.worker.pid > 1 &&
      digest(existing.rowSha256) && digest(existing.headSha256), "Episode handoff identity differs from the registered plan")
    const row = yield* io(() => readPublishedEpisode(root, existing.episode.label))
    if (row !== null) return yield* finishPublishedHandoff(root, p, existing, row, false)
  }
  const { entry, response, planSha256, pid } = yield* stoppedArchive(root, p, ordinal)
  const { episode } = entry
  const train = episode.mode === "TRAIN"
  const c = p.cases.find(candidate => candidate.id === episode.caseId)
  const labels = yield* io(() => readdir(join(root, "rows")))
  const filename = `${episode.label}.json`, published = labels.includes(filename)
  const expectedLabels = schedule().slice(0, schedule().findIndex(row => row.label === episode.label)).map(row => `${row.label}.json`)
  yield* need(canonical(labels.sort()) === canonical([...(published ? [filename] : []), ...expectedLabels].sort()),
    "Recovered episode is not the next registered row")
  const r = yield* loadRuntime()
  const { verifyRecoveredEpisode } = yield* io(() => import("./check.mjs"))
  const frozenLedger = yield* ledger(root, p)
  const dispatch = yield* dispatchSnapshot(root, p)
  const archived = dispatch.completed.filter(row => row.episode.label === episode.label)
  yield* need(frozenLedger.calls === ordinal && archived.length > 0 && archived.at(-1).ordinal === ordinal && archived.every((row, index) =>
    row.ordinal === ordinal - archived.length + index + 1), "Recovered episode wire is not a contiguous settled suffix")
  const wireIds = archived.map(row => row.ordinal), tokens = archived.reduce((sum, row) => sum + row.tokens, 0)
  const stagedWorkerRow = yield* io(() => readWorkerHandoffRow(root, ordinal))
  if (stagedWorkerRow !== null) {
    yield* need(!published, "Staged worker row is visible without its published handoff")
    return yield* finishStagedWorkerHandoff(root, p, r, c, entry, planSha256, pid, existing, stagedWorkerRow, wireIds, tokens,
      frozenLedger.tokens - tokens)
  }
  yield* need(existing?.origin !== "WORKER", "Worker handoff is missing its staged row")
  const verified = yield* withStore(r, root, episode.arm, Effect.gen(function* () {
    const runtime = yield* r.CanonicalAtomV2DurableRuntime
    const native = descriptor => runtime.readContent(descriptor).pipe(Effect.map(bytes => JSON.parse(new TextDecoder().decode(bytes))))
    const checkpoint = yield* native(entry.checkpoint)
    yield* need(checkpoint.episodePrefix?.mediaType === "application/vnd.hswm.evidence-episode-prefix-v1+json" &&
      checkpoint.episodePrefix.byteLength <= 2097152, "Archived hop has no bounded episode prefix")
    const prefix = yield* native(checkpoint.episodePrefix)
    const head = yield* runtime.snapshot
    const history = yield* runtime.history
    const result = train ? yield* Effect.gen(function* () {
      const last = history.at(-1)
      yield* need(head.journalLineageId === checkpoint.journalLineageId && head.canonical.revision === checkpoint.stateRevision + 1 &&
        last?.record.sha256 === head.journalHead.sha256 && last.commit.predecessor.sha256 === checkpoint.headSha256 &&
        last.commit.writeBindings.length === 1, "Replay successor is not the only write at the archived head")
      const binding = last.commit.writeBindings[0]
      const atom = head.canonical.atoms.find(item => canonical(item.key) === canonical(binding.key))
      yield* need(atom?.kind === "semantic_context_policy" && canonical(atom.content) === canonical(binding.payload),
        "Journal did not settle the replay activation proposal")
      const proof = yield* io(() => readCompletionRecord(join(root, "replay-proofs", replayProofName(ordinal, atom.provenance.evidenceSha256))))
      yield* need(proof.contract === "hswm-evidence-replay-proof/v1" && proof.planSha256 === planSha256 && proof.ordinal === ordinal &&
        canonical(proof.checkpoint) === canonical(entry.checkpoint) && proof.responseSha256 === entry.responseSha256 &&
        canonical(proof.proposal.policyKey) === canonical(atom.key) &&
        proof.proposal.outcomeContent.sha256 === atom.provenance.evidenceSha256 &&
        proof.proposal.candidate.command.transitionId === last.commit.receipt.transitionId &&
        canonical(proof.proposal.candidate.writeBindings) === canonical(last.commit.writeBindings),
      "Replay proof does not identify the committed successor")
      const feedback = yield* native(proof.proposal.outcomeContent)
      yield* need(feedback.reward === proof.assessment.reward && feedback.observed === proof.assessment.observed &&
        feedback.source === proof.assessment.source && canonical(feedback.traceContent) === canonical(proof.execution.trace.traceContent),
      "Replay assessment differs from committed feedback")
      const policy = yield* native(atom.content)
      return { status: "UPDATED", execution: proof.execution, assessment: proof.assessment, proposal: proof.proposal,
        readback: { atom, policy } }
    }) : yield* Effect.gen(function* () {
      yield* need(head.journalLineageId === checkpoint.journalLineageId && head.canonical.revision === checkpoint.stateRevision &&
        head.journalHead.sha256 === checkpoint.headSha256, "AUDIT journal differs from the archived checkpoint")
      return yield* auditFinalHop(root, r, runtime, p, c, entry, response, planSha256)
    })
    yield* need(prefix.contract === "hswm-evidence-episode-prefix/v1" && prefix.maximumHops === p.maximumHops &&
      Array.isArray(prefix.hops) && prefix.hops.length === wireIds.length - 1 &&
      (prefix.hops.at(-1)?.result.execution.trace.traceContent.sha256 ?? null) === (checkpoint.previous?.trace.sha256 ?? null),
    "Archived native completed prefix differs from the episode")
    const step = yield* r.readEvidenceStep(runtime, checkpoint.stepKey)
    const visited = yield* Effect.forEach(checkpoint.visited, source => Effect.gen(function* () {
      const article = head.canonical.atoms.find(item => canonical(item.key) === canonical(source.key))
      yield* need(article?.content.sha256 === source.sha256, "Archived source differs from the reopened native record")
      return { ...source, text: new TextDecoder("utf-8", { fatal: true }).decode(yield* runtime.readContent(article.content)) }
    }))
    const integrity = r.inspectEvidenceAction(result.execution.trace.prediction, step.step, visited, allowedResources(c))
    const decision = Either.isRight(integrity) ? integrity.right.action : null
    const rejection = Either.isLeft(integrity) ? integrity.left.code : null
    const status = terminalStatus(decision, rejection, result.assessment.continue, wireIds.length === p.maximumHops)
    yield* need(status !== null || resume, "Archived response does not end the episode")
    const hops = [...prefix.hops, { stepKey: checkpoint.stepKey, decision, rejection, result }]
    yield* need(canonical(visited.map(source => source.sourceId)) === canonical(hops.map(hop => hop.stepKey.atomUid.slice(5))) &&
      prefix.evidenceBytes === visited.reduce((sum, source) => sum + Buffer.byteLength(source.text), 0) &&
      prefix.wireBytes === archived.reduce((sum, row) => sum + row.requestBytes, 0) &&
      prefix.evidenceBytes <= p.maximumEvidenceBytes && prefix.wireBytes <= p.maximumWireBytes,
    "Recovered episode evidence or wire totals differ from the archived route")
    for (const [index, hop] of prefix.hops.entries()) {
      const previous = yield* r.readEvidenceStep(runtime, hop.stepKey)
      const edge = previous.step.edges.find(candidate => candidate.id === hop.decision?.edgeId)
      yield* need(hop.decision?.action === "FOLLOW" && hop.result.assessment.continue && edge &&
        canonical(edge.next) === canonical(hops[index + 1].stepKey), "Recovered episode dropped its admitted continuation")
    }
    const beforeRevision = hops[0].result.execution.assembly.payload.frames[0].stateRevision
    const matchedCommits = train ? hops.every((hop, index) => {
      const receipt = history[beforeRevision + index]?.commit
      return receipt?.writeBindings.length === 1 && canonical(receipt.writeBindings[0].key) === canonical(hop.result.readback?.atom.key)
    }) : hops.every(hop => hop.result.status === "AUDITED" && hop.result.proposal === null && hop.result.readback === null &&
      hop.result.execution.assembly.payload.frames.every(frame => frame.stateRevision === beforeRevision))
    yield* need(Number.isSafeInteger(beforeRevision) && beforeRevision >= 1 &&
      head.canonical.revision === beforeRevision + (train ? hops.length : 0) && matchedCommits,
    "Recovered episode does not match the ordered native commits")
    const keys = new Set(history.slice(0, beforeRevision).flatMap(receipt => receipt.commit.writeBindings.map(write => r.canonicalAtomV2KeyId(write.key))))
    const before = yield* policyRows(runtime, head.canonical.atoms.filter(item => keys.has(r.canonicalAtomV2KeyId(item.key))))
    const question = yield* registeredEpisodeQuestion(runtime, root, p, c, episode.arm)
    const sources = Object.fromEntries(p.nodes.map(n => [n.id, n.source]))
    if (status === null) {
      yield* need(existing === null && !published, "Continuation requires an unclosed original attempt")
      const continued = yield* continueHeldEvidence(r, root, p, runtime, c, entry, planSha256, pid, question, hops, wireIds)
      const final = yield* runtime.snapshot
      const after = yield* policyRows(runtime, final.canonical.atoms)
      const last = continued.result.hops.at(-1)
      const observed = assess(c, last?.stepKey.atomUid.slice(5) ?? "root", last?.decision ?? null, sources)
      const correct = ["ANSWERED", "ABSTAINED"].includes(continued.result.status) && observed.correct
      const row = { ...episode, pid, freshProcess: true, correct, status: continued.result.status, result: continued.result,
        wireIds: continued.wireIds, calls: continued.wireIds.length, tokens: continued.tokens,
        policyBefore: policyHash(before), policyAfter: policyHash(after), before, after, beforeRevision, afterRevision: final.canonical.revision }
      yield* verifyRecoveredEpisode({ root, r, p, row, c, tokensBefore: frozenLedger.tokens - tokens })
      yield* need((yield* runtime.snapshot).journalHead.sha256 === final.journalHead.sha256, "Native head moved during continuation verification")
      return { row, headSha256: final.journalHead.sha256, entry: continued.entry, resumedCalls: continued.pendingCalls }
    }
    const after = yield* policyRows(runtime, head.canonical.atoms)
    const answer = status === "ANSWERED" ? decision.answer : null
    const receipt = { contract: "hswm-evidence-traversal/v1", questionSha256: r.contextHash(question), mode: episode.mode, status, answer,
      evidenceBytes: prefix.evidenceBytes, wireBytes: prefix.wireBytes, maximumHops: p.maximumHops, allowedResources: allowedResources(c),
      ...(rejection === "RESOURCE_OUTSIDE_SCOPE" ? { withheld: { reason: rejection } } : {}), visited: checkpoint.visited,
      hops: hops.map(hop => ({ stepKey: hop.stepKey, decision: hop.decision, rejection: hop.rejection, trace: hop.result.execution.trace.traceContent,
        assessment: hop.result.assessment, policyBefore: hop.result.execution.selection.policyKey, policyAfter: hop.result.readback?.atom.key ?? null })) }
    const receiptContent = yield* runtime.stageContent("application/vnd.hswm.evidence-traversal-v1+json", new TextEncoder().encode(r.contextJson(receipt)))
    const traversal = { ...receipt, hops, receiptContent }
    const correct = ["ANSWERED", "ABSTAINED"].includes(status) && assess(c, checkpoint.stepKey.atomUid.slice(5), decision, sources).correct
    const row = { ...episode, pid, freshProcess: true, correct, status, result: traversal, wireIds, calls: wireIds.length, tokens,
      policyBefore: policyHash(before), policyAfter: policyHash(after), before, after, beforeRevision, afterRevision: head.canonical.revision }
    yield* verifyRecoveredEpisode({ root, r, p, row, c, tokensBefore: frozenLedger.tokens - tokens })
    yield* need((yield* runtime.snapshot).journalHead.sha256 === head.journalHead.sha256, "Native head changed during episode verification")
    return { row, headSha256: head.journalHead.sha256, entry, resumedCalls: null }
  }))
  yield* need(canonical(yield* scope(root)) === canonical(p) && canonical(yield* json(join(root, "worker.lock"))) === canonical({ ...episode, pid }),
    "Episode claim changed before final publication")
  const rowBytes = Buffer.from(JSON.stringify(verified.row))
  yield* need(rowBytes.byteLength <= 8388608, "Recovered episode row exceeds the handoff limit")
  const continued = verified.resumedCalls !== null
  const handoff = continued ? completedWorkerHandoff(verified.entry, planSha256, verified.headSha256, rowBytes, pid) :
    { contract: episodeHandoffContract, planSha256, ordinal, episode, worker: { host: entry.worker.host, pid },
      checkpoint: entry.checkpoint, headSha256: verified.headSha256, rowSha256: sha256(rowBytes) }
  yield* need(existing === null || canonical(existing) === canonical(handoff), "Rebuilt row differs from the saved handoff")
  if (continued) yield* io(() => stageWorkerHandoffRow(root, handoff.ordinal, verified.row, rowBytes))
  if (published) {
    const old = yield* io(() => readPublishedEpisode(root, episode.label))
    yield* need(old !== null && old.equals(rowBytes), "Existing row differs from the verified recovered episode")
  }
  if (existing === null) yield* io(() => publishEpisodeHandoff(root, handoff))
  if (!published) yield* io(() => publishHandoffRow(root, handoff.ordinal, episode.label, verified.row, rowBytes, handoff.origin))
  const stored = yield* io(() => readPublishedEpisode(root, episode.label))
  yield* need(stored !== null, "Recovered row did not become visible")
  const summary = yield* finishPublishedHandoff(root, p, handoff, stored, true)
  return verified.resumedCalls === null ? summary : { ...summary, providerCalls: verified.resumedCalls,
    resumedFromOrdinal: ordinal, finalOrdinal: handoff.ordinal }
})

const finalizeArchivedEpisode = (root, ordinal, resume = false) => Effect.gen(function* () {
  const p = yield* scope(root)
  return yield* Effect.acquireUseRelease(io(() => openEpisodeHandoffGate(root)),
    () => finalizeHeldEpisode(root, p, ordinal, resume), handle => io(() => handle.close()).pipe(Effect.orDie))
})

const one = (root, arm, caseId, label, mode) => Effect.gen(function* () {
  const p = yield* scope(root), episode = { arm, caseId, label, mode }
  yield* claimEpisode(root, episode)
  const r = yield* loadRuntime(), c = p.cases.find(c => c.id === caseId), selectedModel = yield* json(join(root, "model.json"))
  const sources = Object.fromEntries(p.nodes.map(n => [n.id, n.source])), wireIds = []
  const { row, headSha256 } = yield* withStore(r, root, arm, Effect.gen(function* () {
    const runtime = yield* r.CanonicalAtomV2DurableRuntime, before = yield* policies(runtime), beforeRevision = (yield* runtime.snapshot).canonical.revision
    const question = yield* registeredEpisodeQuestion(runtime, root, p, c, arm)
    const input = traversalInput(p, c, question, mode, { base_url: p.transport, model: selectedModel.id, max_tokens: p.maxTokens })
    const result = yield* r.executeEvidenceTraversal(runtime, input, episodePorts(r, root, p, runtime, episode, c, sources, selectedModel, wireIds))
    const after = yield* policies(runtime), head = yield* runtime.snapshot, afterRevision = head.canonical.revision
    yield* need(mode !== "AUDIT" || policyHash(before) === policyHash(after) && beforeRevision === afterRevision, "AUDIT changed canonical state")
    const last = result.hops.at(-1), judged = assess(c, last?.stepKey.atomUid.slice("step:".length) ?? "root", last?.decision ?? null, sources)
    const correct = (result.status === "ANSWERED" || result.status === "ABSTAINED") && judged.correct
    let tokens = 0
    for (const id of wireIds) tokens += (yield* json(join(root, "wire", `${id}-response.json`))).response.usage.total_tokens
    const row = { caseId, arm, label, mode, pid: process.pid, freshProcess: true, correct, status: result.status, result, wireIds,
      calls: wireIds.length, tokens, policyBefore: policyHash(before), policyAfter: policyHash(after), before, after, beforeRevision, afterRevision }
    return { row, headSha256: head.journalHead.sha256 }
  }))
  if (p.dispatchJournal === evidenceDispatchContract && row.wireIds.length > 0) {
    yield* saveWorkerHandoff(root, p, episode, row, headSha256)
  } else {
    yield* save(join(root, "rows", `${label}.json`), row)
    yield* releaseEpisode(root, label)
  }
  return episodeSummary(row)
})
const worker = (root, arm, c, label, mode) => io(async () => {
  const child = await promisify(execFile)(process.execPath, [self, "worker", root, arm, c.id, label, mode], { cwd: process.cwd(), timeout: 240000, maxBuffer: 2097152 })
  return JSON.parse(child.stdout)
})
/** Clone bytes independently while preserving hard-link identity *inside* the new store. */
export const cloneNativeStore = async (input, output) => {
  const source = await realpath(input), dest = join(await realpath(dirname(output)), basename(output))
  if (dest === source || dest.startsWith(source + sep)) throw new Error("Snapshot destination overlaps source")
  const before = await inventory(source), identities = new Map(); let hardlinks = 0
  const copy = async (from, to) => {
    const identity = await lstat(from)
    if (identity.isDirectory()) {
      if ((identity.mode & 0o777) !== 0o700) throw new Error("Native store directory must remain private")
      await mkdir(to, { mode: 0o700 })
      for (const name of await readdir(from)) await copy(join(from, name), join(to, name))
    } else if (identity.isFile()) {
      const group = `${identity.dev}:${identity.ino}`, first = identities.get(group)
      if (first) { await link(first, to); hardlinks++ }
      else { await copyFile(from, to, constants.COPYFILE_EXCL); await chmod(to, identity.mode & 0o777); identities.set(group, to) }
      const copied = await lstat(to)
      if (copied.dev === identity.dev && copied.ino === identity.ino) throw new Error("Clone shares source inode")
    } else throw new Error("Native clone refuses nonregular entries")
  }
  await copy(source, dest)
  if (canonical(before) !== canonical(await inventory(source)) || canonical(before) !== canonical(await inventory(dest))) throw new Error("Snapshot changed during copy")
  return { inventorySha256: sha256(canonical(before)), hardlinks }
}
const copyStore = (root, from, to) => io(async () => {
  const stores = join(root, "stores"), destination = join(stores, to)
  const staging = await mkdtemp(join(root, ".store-copy-"))
  try {
    const copied = await cloneNativeStore(join(stores, from), join(staging, "store"))
    const existing = await lstat(destination).catch(error => { if (error.code === "ENOENT") return null; throw error })
    if (existing !== null) throw new Error(`Store copy destination already exists: ${to}`)
    await rename(join(staging, "store"), destination)
    await syncDirectory(stores)
    return { from, to, ...copied }
  } finally { await rm(staging, { recursive: true, force: true }) }
})

const evaluationRestore = root => Effect.gen(function* () {
  const stores = join(root, "stores"), dest = join(stores, "restored")
  const existing = yield* io(() => lstat(dest).catch(error => { if (error.code === "ENOENT") return null; throw error }))
  if (existing === null) return yield* copyStore(root, "learned", "restored")
  const source = yield* io(() => inventory(join(stores, "learned")))
  const restored = yield* io(() => inventory(dest))
  yield* need(canonical(source) === canonical(restored), "Existing evaluation restore differs from the exact fully trained store")
  return { from: "learned", to: "restored", inventorySha256: sha256(canonical(restored)), verification: "EXISTING_BYTE_INVENTORY" }
})

const withStudyCoordinator = (root, work) => Effect.gen(function* () {
  yield* scope(root)
  return yield* Effect.acquireUseRelease(io(() => openStudyCoordinatorGate(root)), () => work,
    handle => io(() => handle.close()).pipe(Effect.orDie))
})
const runAudit = (root, p, completed) => Effect.gen(function* () {
  const rows = [...completed]
  for (const episode of schedule().slice(completed.length)) {
    const c = p.cases.find(c => c.id === episode.caseId)
    yield* need(c.split === "test" && episode.mode === "AUDIT", "Audit continuation requires completed development and TRAIN")
    rows.push(yield* worker(root, episode.arm, c, episode.label, episode.mode))
  }
  const result = summarize(rows.filter(row => p.arms.includes(row.arm) && row.caseId.startsWith("test-")))
  const report = p.contract === controlledProtocol.contract ? { ...result, scope: controlledProtocol.inferenceBoundary } : result
  yield* save(join(root, "summary.json"), { rows, report, completedAt: new Date().toISOString(), checkpoint: "NOT_ATTESTED", programLearning: false })
  return { status: "EXECUTED_CHECK_PENDING", ...report }
})
const prepareEvaluation = (root, p, r, rows, initialCopies) => Effect.gen(function* () {
  const copies = [...initialCopies]
  // Observation control receives the same facts/outcomes in native CAS, without learned policies.
  const observations = []
  for (const row of rows.filter(row => row.arm === "learned")) {
    const saved = yield* json(join(root, "rows", `${row.label}.json`))
    observations.push({ caseId: saved.caseId, question: p.cases.find(c => c.id === saved.caseId).question,
      hops: saved.result.hops.map(h => ({ step: h.stepKey, action: h.decision, assessment: h.result.assessment,
        prediction: h.result.execution.trace?.prediction ?? null, selectedOperator: h.result.execution.selection.candidateId })) })
  }
  const observationContent = yield* withStore(r, root, "observations", Effect.gen(function* () {
    const runtime = yield* r.CanonicalAtomV2DurableRuntime, before = yield* policies(runtime)
    const content = yield* runtime.stageContent("application/vnd.hswm.completion-observations-v1+json", new TextEncoder().encode(canonical(observations)))
    yield* need(policyHash(before) === policyHash(yield* policies(runtime)), "Observation staging changed W")
    return content
  }))
  let matchedObservationContent
  if (p.contract === controlledProtocol.contract) {
    const projection = yield* io(async () => projectTrainingObservations(observations))
    // Check available question space for the entire cohort before any evaluation call.
    yield* io(async () => p.cases.filter(c => c.split === "test").forEach(c => questionWithTrainingObservations(c.question, projection)))
    for (const arm of sharedObservationArms.filter(arm => arm !== "restored")) {
      const descriptor = yield* withStore(r, root, arm, Effect.gen(function* () {
        const runtime = yield* r.CanonicalAtomV2DurableRuntime
        return yield* runtime.stageContent(matchedObservationMedia, new TextEncoder().encode(projection))
      }))
      yield* need(!matchedObservationContent || canonical(matchedObservationContent) === canonical(descriptor), "Paired conditions stored different observations")
      matchedObservationContent = descriptor
    }
  }
  copies.push(yield* evaluationRestore(root))
  const snapshots = {}
  for (const arm of p.arms) snapshots[arm] = yield* withStore(r, root, arm, Effect.gen(function* () { return yield* policies(yield* r.CanonicalAtomV2DurableRuntime) }), true)
  const matched = matchedObservationContent ? {
    matchedObservationContent, entryContrast: yield* matchedEntryContrast(r, root, p, matchedObservationContent, snapshots)
  } : {}
  yield* io(() => publishCompletionRecord(root, "pre-evaluation.json", { copies, observationContent, snapshots, ...matched }))
})

const resumeTraining = root => Effect.gen(function* () {
  const p = yield* scope(root), r = yield* loadRuntime()
  const { checkTrainingPrefix, checkAuditPrefix } = yield* io(() => import("./check.mjs"))
  const boundary = yield* checkTrainingPrefix(root, p)
  const rows = [...boundary.rows]
  const hasCheckpoint = yield* io(() => lstat(join(root, "pre-evaluation.json"))
    .then(() => true).catch(error => { if (error.code === "ENOENT") return false; throw error }))
  if (hasCheckpoint) {
    yield* checkAuditPrefix(root)
    return { status: "TRAIN_CHECKPOINT_READY", completedEpisodes: rows.length, resumedEpisodes: 0, ...yield* ledger(root, p) }
  }
  const pending = schedule().slice(rows.length).filter(episode => episode.mode === "TRAIN")
  for (const episode of pending) {
    const c = p.cases.find(item => item.id === episode.caseId)
    yield* need(c?.split === "train" && canonical(yield* scope(root)) === canonical(p), "TRAIN registration changed during resumption")
    rows.push(yield* worker(root, episode.arm, c, episode.label, episode.mode))
  }
  yield* need(canonical(yield* scope(root)) === canonical(p), "TRAIN registration changed before evaluation preparation")
  const nativeReadback = ["development", "learned", "observations", "removed"].map(to =>
    ({ from: "frozen", to, sourceHeadSha256: boundary.sourceHeadSha256, verification: "REOPENED_NATIVE_LINEAGE" }))
  yield* prepareEvaluation(root, p, r, rows, nativeReadback)
  return { status: "TRAIN_CHECKPOINT_READY", completedEpisodes: rows.length, resumedEpisodes: pending.length, ...yield* ledger(root, p) }
})

const run = (root, stage = "FULL") => Effect.gen(function* () {
  const p = yield* scope(root), r = yield* loadRuntime()
  yield* need(stage !== "TRAIN_ONLY" || p.contract === controlledProtocol.contract, "TRAIN-only checkpoint requires the v4 study")
  const planSha256 = sha256(yield* io(() => readFile(join(root, "plan.json"))))
  yield* save(join(root, "started.json"), { at: new Date().toISOString(), pid: process.pid, stage, planSha256 })
  const models = yield* io(async () => { const res = await fetch(p.transport + "/models", { signal: AbortSignal.timeout(10000) }); if (!res.ok) throw new Error(`Models ${res.status}`); return boundedJson(res) })
  const selected = p.model === "UNIQUE_REGISTERED_MODEL" && models.data?.length === 1 ? models.data[0] : models.data?.find(m => m.id === p.model)
  yield* need(typeof selected?.id === "string", "NOT_READY: no unambiguous registered model")
  yield* save(join(root, "model.json"), { id: selected.id, checkpoint: "SERVER_MODEL_NAME_ONLY_NOT_CHECKPOINT_ATTESTATION", at: new Date().toISOString() })
  const activationConfig = p.contract === controlledProtocol.contract ? { ...config, alpha: p.explorationAlpha } : config
  yield* withStore(r, root, "frozen", Effect.gen(function* () { yield* seed(r, yield* r.CanonicalAtomV2DurableRuntime, p.nodes, activationConfig) }))
  const copies = []
  copies.push(yield* copyStore(root, "frozen", "development"))
  const rows = []
  for (const c of p.cases.filter(c => c.split === "dev")) {
    const row = yield* worker(root, "development", c, c.id, "AUDIT"); rows.push(row)
  }
  if (stage === "DEVELOPMENT_ONLY") {
    const usage = yield* ledger(root, p)
    yield* need(usage.calls <= 4 && rows.every(row => row.policyBefore === row.policyAfter), "Development-only scope exceeded")
    return { status: "DEVELOPMENT_ONLY_NOT_EFFICACY", rows, calls: usage.calls, tokens: usage.tokens, wUpdates: 0 }
  }
  for (const arm of ["learned", "observations", "removed"]) copies.push(yield* copyStore(root, "frozen", arm))
  for (let round = 0; round < p.rounds; round++) for (const c of p.cases.filter(c => c.split === "train")) rows.push(yield* worker(root, "learned", c, `${c.id}-round-${round}`, "TRAIN"))
  yield* prepareEvaluation(root, p, r, rows, copies)
  if (stage === "TRAIN_ONLY") {
    const usage = yield* ledger(root, p)
    return { status: "TRAIN_CHECKPOINT_READY", completedEpisodes: rows.length, ...usage }
  }
  return yield* runAudit(root, p, rows)
})
const main = () => Effect.gen(function* () {
  const [command, input, ...args] = process.argv.slice(2)
  if (!input || !["prepare", "prepare-controlled", "run", "develop", "train", "resume-training", "resume-audit", "worker", "check", "inspect-dispatch", "recover-dispatch", "replay-archived-hop", "finalize-archived-episode", "resume-archived-episode"].includes(command))
    return { usage: "prepare NEW_ARTIFACT_ROOT USL_CHECKOUT [MODEL_ID] | prepare-controlled NEW_ARTIFACT_ROOT ARCHIVED_V3_STUDY [MODEL_ID] | run ROOT | develop ROOT | train ROOT | resume-training ROOT | resume-audit ROOT | inspect-dispatch ROOT | recover-dispatch ROOT ORDINAL | replay-archived-hop ROOT ORDINAL | finalize-archived-episode ROOT ORDINAL | resume-archived-episode ROOT ORDINAL | check ROOT (managed runner); worker is internal" }
  const root = resolve(input)
  if (command === "prepare") return yield* prepare(root, args[0] ?? "../USL", args[1])
  if (command === "prepare-controlled") {
    yield* need(!!args[0], "prepare-controlled requires the archived v3 study root")
    return yield* prepare(root, args[0], args[1], controlledProtocol)
  }
  yield* need(!(yield* io(() => lstat(root))).isSymbolicLink(), "Use the physical study directory for the native store")
  if (command === "inspect-dispatch") return yield* dispatchSnapshot(root)
  if (command === "recover-dispatch") {
    yield* need(args.length === 1 && /^[1-9][0-9]{0,2}$/.test(args[0]), "Recovery requires one exact dispatch ordinal")
    const { plan, planSha256 } = yield* dispatchRegistration(root)
    return yield* io(() => recoverEvidenceResponseProjection(root, plan, planSha256, Number(args[0])))
  }
  if (command === "replay-archived-hop") {
    yield* need(args.length === 1 && /^[1-9][0-9]{0,2}$/.test(args[0]), "Replay requires one exact dispatch ordinal")
    return yield* replayArchivedHop(root, Number(args[0]))
  }
  if (command === "finalize-archived-episode" || command === "resume-archived-episode") {
    yield* need(args.length === 1 && /^[1-9][0-9]{0,2}$/.test(args[0]), "Recovery requires one exact dispatch ordinal")
    return yield* finalizeArchivedEpisode(root, Number(args[0]), command === "resume-archived-episode")
  }
  if (command === "run") return yield* withStudyCoordinator(root, run(root))
  if (command === "develop") return yield* withStudyCoordinator(root, run(root, "DEVELOPMENT_ONLY"))
  if (command === "train") return yield* withStudyCoordinator(root, run(root, "TRAIN_ONLY"))
  if (command === "resume-training") return yield* withStudyCoordinator(root, resumeTraining(root))
  if (command === "worker") return yield* one(root, ...args)
  const { check, checkAuditPrefix } = yield* io(() => import("./check.mjs"))
  if (command === "resume-audit") return yield* withStudyCoordinator(root, Effect.gen(function* () {
    const p = yield* scope(root)
    yield* need(p.contract === controlledProtocol.contract, "Audit resumption requires the v4 study")
    const rows = yield* checkAuditPrefix(root)
    yield* need(canonical(yield* scope(root)) === canonical(p), "Plan changed during audit verification")
    return yield* runAudit(root, p, rows)
  }))
  return yield* check(root)
})
export const recordWorkerFailure = (root, command, error) => {
  const failure = { tag: error?._tag, operation: error?.operation, reason: error?.reason, code: error?.code, detail: error?.detail,
    ...(error?._tag === "EvidenceTraversalTransportError" ? { receiptContent: error.receiptContent } : {}) }
  return writeFile(join(root, `failure-${process.pid}.json`),
    JSON.stringify({ at: new Date().toISOString(), command, error: String(error), failure }, null, 2), { flag: "wx", mode: 0o600 })
}
if (process.argv[1] && resolve(process.argv[1]) === self) {
  Effect.runPromise(Effect.either(main())).then(result => {
    if (Either.isLeft(result)) throw result.left
    process.stdout.write(JSON.stringify(result.right) + "\n")
  }).catch(async error => {
    const message = String(error)
    const root = process.argv[3] ? resolve(process.argv[3]) : null
    if (root && !["inspect-dispatch", "recover-dispatch"].includes(process.argv[2])) { try { await recordWorkerFailure(root, process.argv[2], error) } catch {} }
    process.stderr.write(message + "\n"); process.exitCode = 1
  })
}
