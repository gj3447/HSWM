/** Offline replay of original wire, native state and external outcomes; no provider calls. */
import { readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { io, need, json, loadRuntime, withStore, policies, policyHash, inventory, readMatchedObservations, matchedEntryContrast, episodeSummary, ledger } from "./run.mjs"
import { assess, parseAction, canonical, sha256, permittedStep, features, replayLinear, summarize, cases, protocol, allowedResources, evidenceChoices } from "./domain.mts"
import { stepFor, target } from "./bootstrap.mjs"
import { schedule, validateProtocol, actualTokens, validateTokenBudget } from "./guards.mts"
import { controlledProtocol, projectTrainingObservations, questionWithTrainingObservations, usesMatchedObservations } from "./matched-observations.mts"
const same = (a, b) => canonical(a) === canonical(b)

const readClosedPrefix = (root, registered, training) => Effect.gen(function* () {
  const rootNames = yield* io(() => readdir(root))
  yield* need(!rootNames.includes("worker.lock") && !rootNames.includes("summary.json"),
    `${training ? "TRAIN" : "Audit"} resumption requires an unlocked, unfinished episode boundary`)
  const order = schedule(), auditStart = order.findIndex(episode => cases.find(c => c.id === episode.caseId).split === "test")
  const minimum = training ? order.findIndex(episode => episode.mode === "TRAIN") : auditStart
  const maximum = training ? auditStart : order.length
  const [rowFiles, attempts, wireFiles] = yield* Effect.all(["rows", "attempts", "wire"].map(dir =>
    io(() => readdir(join(root, dir), { withFileTypes: true }))))
  const names = files => files.map(file => file.name).sort()
  const expected = order.slice(0, rowFiles.length), expectedNames = expected.map(episode => `${episode.label}.json`).sort()
  yield* need(rowFiles.length >= minimum && rowFiles.length <= maximum &&
    [...rowFiles, ...attempts, ...wireFiles].every(file => file.isFile()) &&
    same(names(rowFiles), expectedNames) && same(names(attempts), expectedNames),
    "Unfinished, unregistered or out-of-order episode in the audit checkpoint")
  let wireCount = 0
  const rows = yield* Effect.forEach(expected, episode => Effect.gen(function* () {
    const file = `${episode.label}.json`
    const row = yield* json(join(root, "rows", file)), attempt = yield* json(join(root, "attempts", file))
    yield* need(Number.isSafeInteger(row.pid) && row.pid > 0 && same(attempt, { ...episode, pid: row.pid }) &&
      same({ label: row.label, caseId: row.caseId, arm: row.arm, mode: row.mode }, episode),
      "Attempt/row identity mismatch at audit checkpoint")
    yield* need(Array.isArray(row.wireIds) && row.wireIds.length <= protocol.maximumHops &&
      row.wireIds.every((id, index) => id === wireCount + index + 1), "Incomplete or reordered provider calls in checkpoint")
    wireCount += row.wireIds.length
    return episodeSummary(row)
  }))
  const expectedWire = Array.from({ length: wireCount }, (_, i) => ["request.json", "request.body", "response.json", "response.body", "tokens.json"]
    .map(part => `${i + 1}-${part}`)).flat().sort()
  yield* need(same(names(wireFiles), expectedWire), "Unresolved or unregistered provider artifacts at audit checkpoint")
  if (registered?.dispatchJournal !== undefined) yield* ledger(root, registered)
  return rows
})

export const readAuditResumeRows = (root, registered) => readClosedPrefix(root, registered, false)

const verifyNativeEpisode = ({ root, r, p, row, c, model, question, sources, seenWire, tokens, runtime }) => Effect.gen(function* () {
  const native = content => runtime.readContent(content).pipe(Effect.map(b => JSON.parse(new TextDecoder().decode(b))))
  const state = (yield* runtime.snapshot).canonical, receipt = yield* native(row.result.receiptContent)
  let rowTokens = 0, updates = 0, duplicate = null
  yield* need(receipt.status === row.status && receipt.answer === row.result.answer && receipt.hops.length === row.result.hops.length &&
    receipt.questionSha256 === r.contextHash(question), "Native traversal receipt mismatch")
  yield* need(same(receipt.allowedResources, allowedResources(c)) && same(receipt.withheld ?? null, row.result.withheld ?? null), "Resource scope/withholding mismatch")
  yield* need(same(receipt.hops, row.result.hops.map(h => ({ stepKey: h.stepKey, decision: h.decision, rejection: h.rejection,
    trace: h.result.execution.trace?.traceContent ?? null, assessment: h.result.assessment,
    policyBefore: h.result.execution.selection.policyKey, policyAfter: h.result.readback?.atom.key ?? null }))), "Saved actions/assessments differ from native receipt")
  const current = new Map(row.before.map(s => [s.key.atomUid, structuredClone(s.policy)]))
  for (let index = 0; index < row.result.hops.length; index++) {
    const h = row.result.hops[index], trace = h.result.execution.trace, wireId = row.wireIds[index], step = h.stepKey.atomUid.slice(5), selection = h.result.execution.selection
    yield* need(!!trace && wireId === seenWire.size + 1 && permittedStep(c, step), "Missing, reordered or out-of-scope call")
    seenWire.add(wireId)
    const stored = yield* native(trace.traceContent), request = yield* native(stored.requestContent), response = yield* native(stored.responseContent)
    yield* need(request.presentation === p.presentation, "Unexpected presentation version")
    const wire = yield* native(stored.transport.request), reply = yield* native(stored.transport.response)
    const expectedOptions = evidenceChoices(stepFor(p.nodes.find(n => n.id === step)), sources, allowedResources(c))
    const format = r.evidenceActionUncertaintyFormat
    yield* need(wire.model === model.id && wire.max_tokens === p.maxTokens &&
      request.uncertaintyFormat === format && same(request.predictionOptions, expectedOptions) &&
      same(wire.response_format, r.predictionResponseFormat(expectedOptions, format)) &&
      expectedOptions.includes(trace.prediction), "Finite action space differs from current source/scope, or prediction was repaired")
    yield* need(sha256(yield* io(() => readFile(join(root, "wire", `${wireId}-request.body`)))) === stored.transport.request.sha256 &&
      sha256(yield* io(() => readFile(join(root, "wire", `${wireId}-response.body`)))) === stored.transport.response.sha256, "Raw wire bytes differ from native hashes")
    const actualRequest = yield* json(join(root, "wire", `${wireId}-request.json`)), actualResponse = yield* json(join(root, "wire", `${wireId}-response.json`))
    const expectedPrompt = yield* r.renderContextPrompt(h.result.execution.assembly, p.presentation)
    yield* need(same(wire, actualRequest) && same(reply, actualResponse.response) && actualResponse.label === row.label &&
      request.prompt === expectedPrompt && expectedPrompt === wire.messages[0].content && same(request.assembly, h.result.execution.assembly) &&
      same(JSON.parse(reply.choices[0].message.content), response) && stored.prediction === trace.prediction && response.prediction === trace.prediction,
      "Native execution differs from actual provider wire")
    const tokenized = yield* json(join(root, "wire", `${wireId}-tokens.json`))
    yield* io(async () => validateTokenBudget(tokenized, tokens + rowTokens, wire.max_tokens))
    rowTokens += yield* io(async () => actualTokens(reply))
    const x = features(c.question, index, p.nodes.find(n => n.id === step).edges.length)
    const event = r.contextJson({ question, hop: index, remainingHops: p.maximumHops - index, previous: row.result.hops[index - 1]?.result.execution.trace?.traceContent.sha256 ?? null, allowedResources: allowedResources(c) })
    yield* need(same(selection.features.values, x) && selection.features.eventSha256 === r.contextHash(event) &&
      request.assembly.payload.event === event, "Features or provider event differ from the frozen question, hop or TRAIN observation input")
    const used = current.get(selection.policyKey.atomUid)
    yield* need(!!used && selection.policySha256 === r.contextHash(used), "Selected W differs from reopened state")
    const outcome = assess(c, step, parseAction(trace.prediction), sources), expectedReward = h.rejection ? 0 : Number(outcome.correct)
    const actionOutcome = yield* native(JSON.parse(h.result.assessment.observed).outcome)
    const visited = row.result.hops.slice(0, index + 1).map(prior => { const id = prior.stepKey.atomUid.slice(5); return { sourceId: id, sha256: sha256(sources[id]), text: sources[id] } })
    const integrity = r.inspectEvidenceAction(trace.prediction, stepFor(p.nodes.find(n => n.id === step)), visited, allowedResources(c))
    yield* need((Either.isLeft(integrity) ? integrity.left.code : null) === h.rejection &&
      same(h.decision, Either.isLeft(integrity) ? null : integrity.right.action) &&
      actionOutcome.actionIntegrity === (h.rejection ?? "VALID"), "Action integrity differs from activated source replay")
    yield* need(same(JSON.parse(actionOutcome.external.observed), { caseId: c.id, ...outcome }) && h.result.assessment.reward === expectedReward,
      "External reward not reproduced from original action/source")
    if (row.mode === "AUDIT") yield* need(h.result.proposal === null && h.result.readback === null, "AUDIT wrote a successor")
    else {
      const proposal = h.result.proposal
      yield* need(!!proposal && !!h.result.readback && proposal.policyKey.revisionId === selection.policyKey.revisionId + 1, "TRAIN successor/readback absent")
      const expectedArms = replayLinear(used.arms, selection.candidateId, x, expectedReward)
      const expected = { ...used, arms: expectedArms, feedbackSha256: proposal.outcomeContent.sha256 }
      yield* need(same(expected, proposal.policy) && same(expected, h.result.readback.policy), "Independent LinUCB replay differs from saved W")
      const atom = state.atoms.find(a => same(a.key, proposal.policyKey))
      yield* need(!!atom && same(yield* native(atom.content), expected), "Successor not present in native durable state")
      const feedback = yield* native(proposal.outcomeContent)
      yield* need(feedback.reward === expectedReward && same(feedback.traceContent, trace.traceContent), "Native feedback/trace mismatch")
      current.set(selection.policyKey.atomUid, expected); updates++
      if (duplicate === null) duplicate = { c, step, event, trace, assessment: h.result.assessment }
    }
  }
  for (const saved of row.after) yield* need(same(saved.policy, current.get(saved.key.atomUid)), "Episode end W differs from arithmetic replay")
  return { rowTokens, updates, duplicate }
})

/** A recovered row passes the normal checks against the wire, evaluator and admitted W. */
export const verifyRecoveredEpisode = ({ root, r, p, row, c, tokensBefore }) => Effect.gen(function* () {
  const train = row.mode === "TRAIN"
  yield* need((train || row.mode === "AUDIT") && row.wireIds.length > 0 && row.wireIds.length <= p.maximumHops &&
    row.wireIds.length === row.result.hops.length && Number.isSafeInteger(row.wireIds[0]) &&
    row.wireIds[0] >= 1 && row.wireIds[0] <= p.maximumCalls && Number.isSafeInteger(tokensBefore) && tokensBefore >= 0 &&
    row.calls === row.result.hops.length && row.result.mode === row.mode &&
    row.policyBefore === policyHash(row.before) && row.policyAfter === policyHash(row.after),
    "Invalid recovered row verification boundary")
  const model = yield* json(join(root, "model.json"))
  yield* need(typeof model.id === "string" && (p.model === "UNIQUE_REGISTERED_MODEL" || model.id === p.model),
    "Recovered episode model identity differs")
  const sources = Object.fromEntries(p.nodes.map(node => [node.id, node.source]))
  const seenWire = new Set(Array.from({ length: row.wireIds[0] - 1 }, (_, index) => index + 1))
  const verified = yield* withStore(r, root, row.arm, Effect.gen(function* () {
    const runtime = yield* r.CanonicalAtomV2DurableRuntime
    const state = yield* runtime.snapshot
    yield* need(row.afterRevision === state.canonical.revision && row.afterRevision === row.beforeRevision + (train ? row.calls : 0) &&
      row.policyAfter === policyHash(yield* policies(runtime)), "Recovered row differs from the exact native head")
    let question = c.question
    if (!train) {
      yield* need(same(row.before, row.after) && row.policyBefore === row.policyAfter, "Recovered AUDIT changed the frozen W")
      const pre = c.split !== "dev" ? yield* json(join(root, "pre-evaluation.json")) : null
      yield* need(pre === null || Array.isArray(pre.snapshots?.[row.arm]) && row.policyAfter === policyHash(pre.snapshots[row.arm]),
        "Recovered AUDIT did not consume its registered frozen arm")
      if (usesMatchedObservations(p, row.arm, c.split)) {
        const expected = pre?.entryContrast?.rows.find(item => item.caseId === c.id)
        const selection = row.result.hops[0]?.result.execution.selection
        yield* need(!!expected && !!selection && same(selection.features, expected.features),
          "Recovered AUDIT does not match its registered first-hop features")
        const { candidateId, policyKey, policyContent, policySha256 } = selection
        yield* need(same({ candidateId, policyKey, policyContent, policySha256 }, expected.arms[row.arm]),
          "Recovered AUDIT does not match its registered first-hop selection")
        const observation = yield* readMatchedObservations(runtime, pre.matchedObservationContent)
        question = yield* io(async () => questionWithTrainingObservations(c.question, observation))
      }
    }
    return yield* verifyNativeEpisode({ root, r, p, row, c, model, question, sources, seenWire, tokens: tokensBefore, runtime })
  }), true)
  const last = row.result.hops.at(-1)
  const judged = assess(c, last.stepKey.atomUid.slice(5), last.decision, sources)
  const correct = ["ANSWERED", "ABSTAINED"].includes(row.status) && judged.correct
  yield* need(row.status === row.result.status && correct === row.correct, "Recovered episode outcome differs from evaluation")
  yield* need(verified.rowTokens === row.tokens && verified.updates === (train ? row.result.hops.length : 0),
    "Recovered episode costs or writes differ")
})

/** Reopen only initialized TRAIN prefixes and audit every settled observation before any new worker. */
export const checkTrainingPrefix = (root, p) => Effect.gen(function* () {
  const started = yield* json(join(root, "started.json"))
  const planBytes = yield* io(() => readFile(join(root, "plan.json")))
  yield* need(p.contract === controlledProtocol.contract && same(JSON.parse(planBytes), p) &&
    ["TRAIN_ONLY", "FULL"].includes(started.stage) && started.planSha256 === sha256(planBytes),
  "TRAIN resumption requires the exact started v4 study")
  const rows = yield* readClosedPrefix(root, p, true)
  const storeBefore = yield* io(() => inventory(join(root, "stores")))
  const model = yield* json(join(root, "model.json"))
  yield* need(typeof model.id === "string" && model.id.length > 0 &&
    (p.model === "UNIQUE_REGISTERED_MODEL" || model.id === p.model), "TRAIN checkpoint has a different model identity")
  const r = yield* loadRuntime()
  const binding = arm => withStore(r, root, arm, Effect.gen(function* () {
    const runtime = yield* r.CanonicalAtomV2DurableRuntime
    const snapshot = yield* runtime.snapshot
    return { headSha256: snapshot.journalHead.sha256, revision: snapshot.canonical.revision,
      policy: policyHash(yield* policies(runtime)), history: yield* runtime.history }
  }), true)
  const frozen = yield* binding("frozen"), learned = yield* binding("learned")
  yield* need(learned.history[frozen.revision - 1]?.record.sha256 === frozen.headSha256, "TRAIN store is outside its frozen native lineage")
  for (const arm of ["development", "observations", "removed"]) {
    const control = yield* binding(arm)
    yield* need(control.headSha256 === frozen.headSha256 && control.policy === frozen.policy,
      `TRAIN control differs from its frozen native lineage: ${arm}`)
  }
  const sources = Object.fromEntries(p.nodes.map(node => [node.id, node.source])), seenWire = new Set()
  let tokens = 0, previous = frozen.policy, revision = frozen.revision
  for (const short of rows) {
    const row = yield* json(join(root, "rows", `${short.label}.json`))
    const c = p.cases.find(candidate => candidate.id === row.caseId)
    yield* need(!!c && (row.mode === "TRAIN" ? c.split === "train" : c.split === "dev"),
      "TRAIN checkpoint case identity was changed")
    const isTrain = row.mode === "TRAIN", before = isTrain ? previous : frozen.policy
    const baseRevision = isTrain ? revision : frozen.revision
    const last = row.result.hops.at(-1)
    const judged = assess(c, last?.stepKey.atomUid.slice(5) ?? "root", last?.decision ?? null, sources)
    yield* need(same(episodeSummary(row), short) && row.freshProcess === true && row.pid !== process.pid &&
      row.result.mode === row.mode && row.status === row.result.status &&
      row.correct === (["ANSWERED", "ABSTAINED"].includes(row.status) && judged.correct) &&
      row.calls === row.result.hops.length && row.wireIds.length === row.calls && row.beforeRevision === baseRevision &&
      row.policyBefore === before && row.policyBefore === policyHash(row.before) && row.policyAfter === policyHash(row.after) &&
      (isTrain ? row.afterRevision === revision + row.calls
        : row.afterRevision === frozen.revision && row.policyAfter === frozen.policy),
    "TRAIN episode outcome or policy chain differs from its registered checkpoint")
    const verified = yield* withStore(r, root, row.arm, Effect.gen(function* () {
      const runtime = yield* r.CanonicalAtomV2DurableRuntime
      return yield* verifyNativeEpisode({ root, r, p, row, c, model, question: c.question, sources, seenWire, tokens, runtime })
    }), true)
    yield* need(verified.rowTokens === row.tokens && verified.updates === (isTrain ? row.calls : 0),
      "TRAIN checkpoint costs or native writes differ from the archived episode")
    if (isTrain) {
      yield* need(row.result.hops.every((hop, index) => {
        const commit = learned.history[revision + index]?.commit
        return commit?.writeBindings.length === 1 && same(commit.writeBindings, hop.result.proposal?.candidate.writeBindings ?? null)
      }), "TRAIN checkpoint is missing its ordered native admissions")
      previous = row.policyAfter
      revision = row.afterRevision
    }
    tokens += verified.rowTokens
  }
  const counted = yield* ledger(root, p)
  yield* need(learned.policy === previous && learned.revision === revision && counted.calls === seenWire.size &&
    counted.tokens === tokens && same(rows, yield* readClosedPrefix(root, p, true)) &&
    same(storeBefore, yield* io(() => inventory(join(root, "stores")))),
  "TRAIN checkpoint changed during offline verification")
  return { rows, sourceHeadSha256: frozen.headSha256 }
})

const checkStudy = (root, resume) => Effect.gen(function* () {
  const planBytes = yield* io(() => readFile(join(root, "plan.json")))
  const p = JSON.parse(planBytes), pre = yield* json(join(root, "pre-evaluation.json"))
  yield* io(async () => validateProtocol(p))
  yield* need(p.pins.length > 0, "Missing implementation pins")
  for (const pin of p.pins) yield* need(sha256(yield* io(() => readFile(pin.path))) === pin.sha256, `Checker implementation/source drift: ${pin.path}`)
  const model = yield* json(join(root, "model.json"))
  yield* need(typeof model.id === "string" && model.id.length > 0 &&
    (p.model === "UNIQUE_REGISTERED_MODEL" || model.id === p.model), "Model identity differs from the registered study")
  let summary
  if (resume) {
    const started = yield* json(join(root, "started.json"))
    yield* need(p.contract === controlledProtocol.contract && (started.stage === "FULL" || started.stage === "TRAIN_ONLY") &&
      started.planSha256 === sha256(planBytes), "Audit checkpoint differs from the started v4 study")
    summary = { rows: yield* readAuditResumeRows(root, p) }
  } else {
    summary = yield* json(join(root, "summary.json"))
  }
  const r = yield* loadRuntime()
  const expectedSchedule = schedule()
  yield* need((resume || summary.rows.length === expectedSchedule.length) && summary.rows.every((row, i) =>
    row.label === expectedSchedule[i].label && row.arm === expectedSchedule[i].arm && row.caseId === expectedSchedule[i].caseId), "Missing, duplicated or reordered episode")
  const storeBefore = yield* io(() => inventory(join(root, "stores"))), seenWire = new Set(), sources = Object.fromEntries(p.nodes.map(n => [n.id, n.source]))
  yield* need(policyHash(pre.snapshots.frozen) === policyHash(pre.snapshots.observations) && policyHash(pre.snapshots.frozen) === policyHash(pre.snapshots.removed) &&
    policyHash(pre.snapshots.learned) === policyHash(pre.snapshots.restored), "Control/restore policy mismatch")
  if (p.contract === controlledProtocol.contract) {
    yield* need(Object.values(pre.snapshots).flat().every(snapshot => snapshot.policy.config.alpha === p.explorationAlpha),
      "Paired arms did not share the registered exploration configuration")
    const contrast = yield* matchedEntryContrast(r, root, p, pre.matchedObservationContent, pre.snapshots)
    yield* need(same(contrast, pre.entryContrast), "Stored first-operator comparison differs from native AUDIT selection")
  }
  let updates = 0, tokens = 0, duplicate = null
  let previousTrainingPolicy = policyHash(pre.snapshots.frozen)
  const replayRows = [], expectedObservations = []
  for (const [rowIndex, short] of summary.rows.entries()) {
    const row = yield* json(join(root, "rows", `${short.label}.json`)), c = p.cases.find(c => c.id === row.caseId)
    yield* need(!!c && row.label === short.label && row.caseId === short.caseId && row.arm === short.arm && row.mode === expectedSchedule[rowIndex].mode &&
      row.freshProcess === true && row.pid !== process.pid && row.result.hops.length <= p.maximumHops &&
      row.wireIds.length === row.result.hops.length && row.calls === row.wireIds.length, "Missing case, fresh worker or complete wire")
    yield* need(row.policyBefore === policyHash(row.before) && row.policyAfter === policyHash(row.after), "Row policy hash mismatch")
    if (row.mode === "TRAIN") {
      yield* need(row.policyBefore === previousTrainingPolicy, "TRAIN policy chain differs between episodes")
      previousTrainingPolicy = row.policyAfter
    }
    if (row.mode === "AUDIT") yield* need(row.beforeRevision === row.afterRevision && row.policyBefore === row.policyAfter &&
      (c.split === "dev" || row.policyBefore === policyHash(pre.snapshots[row.arm])), "AUDIT did not consume exact frozen arm")
    if (usesMatchedObservations(p, row.arm, c.split)) {
      const expected = pre.entryContrast.rows.find(item => item.caseId === c.id)
      const selection = row.result.hops[0]?.result.execution.selection
      yield* need(!!selection && !!expected && same(selection.features, expected.features), "AUDIT used different first-hop features")
      const { candidateId, policyKey, policyContent, policySha256 } = selection
      yield* need(same({ candidateId, policyKey, policyContent, policySha256 }, expected.arms[row.arm]),
        "AUDIT first choice differs from the pre-evaluation comparison")
    }
    const last = row.result.hops.at(-1), judged = assess(c, last?.stepKey.atomUid.slice(5) ?? "root", last?.decision ?? null, sources)
    const correct = ["ANSWERED", "ABSTAINED"].includes(row.status) && judged.correct
    yield* need(correct === short.correct && correct === row.correct && row.status === row.result.status, "Outcome recomputation mismatch")
    const verified = yield* withStore(r, root, row.arm, Effect.gen(function* () {
      const runtime = yield* r.CanonicalAtomV2DurableRuntime
      let question = c.question
      if (usesMatchedObservations(p, row.arm, c.split)) {
        const observation = yield* readMatchedObservations(runtime, pre.matchedObservationContent)
        yield* need(observation === projectTrainingObservations(expectedObservations), "Model input observations do not match the verified training outcomes")
        question = yield* io(async () => questionWithTrainingObservations(c.question, observation))
      }
      return yield* verifyNativeEpisode({ root, r, p, row, c, model, question, sources, seenWire, tokens, runtime })
    }), true)
    const { rowTokens } = verified
    updates += verified.updates
    duplicate ??= verified.duplicate
    yield* need(rowTokens === row.tokens && rowTokens === short.tokens, "Episode cost mismatch")
    tokens += rowTokens
    if (row.mode === "TRAIN") expectedObservations.push({ caseId: row.caseId, question: c.question,
      hops: row.result.hops.map(h => ({ step: h.stepKey, action: h.decision, assessment: h.result.assessment,
        prediction: h.result.execution.trace?.prediction ?? null, selectedOperator: h.result.execution.selection.candidateId })) })
    replayRows.push({ ...short, correct })
  }
  yield* need(updates > 0 && policyHash(pre.snapshots.frozen) !== previousTrainingPolicy &&
    policyHash(pre.snapshots.learned) === previousTrainingPolicy, "Missing or mismatched final TRAIN policy")
  // Current runtime must reject an already consumed trace, even when supplied a fresh context plan.
  const duplicateResult = yield* withStore(r, root, "learned", Effect.gen(function* () {
    const runtime = yield* r.CanonicalAtomV2DurableRuntime, before = yield* policies(runtime)
    const node = p.nodes.find(n => n.id === duplicate.step), plan = yield* r.prepareSemanticContext(runtime, { ...stepFor(node).spec, event: duplicate.event })
    const latest = before.find(s => s.key.atomUid === `policy:${duplicate.step}`)
    const result = yield* Effect.either(r.prepareActivationLearning(runtime, plan, { traceContent: duplicate.trace.traceContent, reward: duplicate.assessment.reward,
      observed: duplicate.assessment.observed, source: duplicate.assessment.source }, target(latest.key.atomUid, latest.key.revisionId + 1)))
    yield* need(Either.isLeft(result) && result.left.code === "ACTIVATION_BINDING_INVALID" && result.left.detail.includes("current admitted activation policy"), "Expected stale/duplicate policy refusal")
    yield* need(policyHash(before) === policyHash(yield* policies(runtime)), "Duplicate attempt changed W")
    return { status: "REFUSED_STALE_POLICY", code: result.left.code, detail: result.left.detail, independentIdempotencyClaim: false }
  }), true)
  const observation = yield* withStore(r, root, "observations", Effect.gen(function* () {
    const runtime = yield* r.CanonicalAtomV2DurableRuntime
    return JSON.parse(new TextDecoder().decode(yield* runtime.readContent(pre.observationContent)))
  }), true)
  yield* need(observation.length === 12 && same(observation, expectedObservations), "Observation control differs from actual training facts/outcomes")
  for (const arm of p.arms) yield* withStore(r, root, arm, Effect.gen(function* () {
    yield* need(policyHash(yield* policies(yield* r.CanonicalAtomV2DurableRuntime)) === policyHash(pre.snapshots[arm]), "Final evaluation state drift")
  }), true)
  const wireFiles = yield* io(() => readdir(join(root, "wire")))
  yield* need(seenWire.size === wireFiles.filter(n => /^\d+-request.json$/.test(n)).length && seenWire.size <= p.maximumCalls && tokens <= p.maximumTotalTokens, "Call/token budget mismatch")
  yield* need(same(storeBefore, yield* io(() => inventory(join(root, "stores")))), "Checker changed native bytes")
  if (p.dispatchJournal !== undefined) {
    const durable = yield* ledger(root, p)
    yield* need(durable.calls === seenWire.size && durable.tokens === tokens, "Durable dispatch tally differs from audited usage")
  }
  if (resume) {
    yield* need(same(replayRows, yield* readAuditResumeRows(root, p)), "Audit checkpoint changed during verification")
    return replayRows
  }
  const result = summarize(replayRows.filter(row => row.caseId.startsWith("test-")))
  const report = p.contract === controlledProtocol.contract ? { ...result, scope: controlledProtocol.inferenceBoundary } : result
  yield* need(same(report, summary.report), "Summary differs from recomputed outcomes")
  return { status: "PASS", updates, calls: seenWire.size, tokens, duplicateResult, storesUnchanged: true, ...report }
})

export const checkAuditPrefix = root => checkStudy(root, true)
export const check = root => checkStudy(root, false)
