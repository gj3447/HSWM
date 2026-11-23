/** Offline replay of original wire, native state and external outcomes; no provider calls. */
import { readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { io, need, json, loadRuntime, withStore, policies, policyHash, inventory, readMatchedObservations, matchedEntryContrast } from "./run.mjs"
import { assess, parseAction, canonical, sha256, permittedStep, features, replayLinear, summarize, cases, protocol, allowedResources, evidenceChoices } from "./domain.mts"
import { stepFor, target } from "./bootstrap.mjs"
import { schedule, validateProtocol, actualTokens, validateTokenBudget } from "./guards.mts"
import { controlledProtocol, projectTrainingObservations, questionWithTrainingObservations, usesMatchedObservations } from "./matched-observations.mts"
const same = (a, b) => canonical(a) === canonical(b)
export const check = root => Effect.gen(function* () {
  const p = yield* json(join(root, "plan.json")), summary = yield* json(join(root, "summary.json")), pre = yield* json(join(root, "pre-evaluation.json")), r = yield* loadRuntime()
  yield* io(async () => validateProtocol(p))
  yield* need(p.pins.length > 0, "Missing implementation pins")
  for (const pin of p.pins) yield* need(sha256(yield* io(() => readFile(pin.path))) === pin.sha256, `Checker implementation/source drift: ${pin.path}`)
  const expectedSchedule = schedule()
  yield* need(summary.rows.length === expectedSchedule.length && summary.rows.every((row, i) =>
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
  const replayRows = [], expectedObservations = []
  for (const [rowIndex, short] of summary.rows.entries()) {
    const row = yield* json(join(root, "rows", `${short.label}.json`)), c = p.cases.find(c => c.id === row.caseId)
    yield* need(!!c && row.label === short.label && row.caseId === short.caseId && row.arm === short.arm && row.mode === expectedSchedule[rowIndex].mode &&
      row.freshProcess === true && row.pid !== process.pid && row.result.hops.length <= p.maximumHops &&
      row.wireIds.length === row.result.hops.length && row.calls === row.wireIds.length, "Missing case, fresh worker or complete wire")
    yield* need(row.policyBefore === policyHash(row.before) && row.policyAfter === policyHash(row.after), "Row policy hash mismatch")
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
    let rowTokens = 0
    yield* withStore(r, root, row.arm, Effect.gen(function* () {
      const runtime = yield* r.CanonicalAtomV2DurableRuntime, native = content => runtime.readContent(content).pipe(Effect.map(b => JSON.parse(new TextDecoder().decode(b))))
      const state = (yield* runtime.snapshot).canonical, receipt = yield* native(row.result.receiptContent)
      let question = c.question
      if (usesMatchedObservations(p, row.arm, c.split)) {
        const observation = yield* readMatchedObservations(runtime, pre.matchedObservationContent)
        yield* need(observation === projectTrainingObservations(expectedObservations), "Model input observations do not match the verified training outcomes")
        question = yield* io(async () => questionWithTrainingObservations(c.question, observation))
      }
      yield* need(receipt.status === row.status && receipt.answer === row.result.answer && receipt.hops.length === row.result.hops.length &&
        receipt.questionSha256 === r.contextHash(question), "Native traversal receipt mismatch")
      yield* need(same(receipt.allowedResources, allowedResources(c)) && same(receipt.withheld ?? null, row.result.withheld ?? null), "Resource scope/withholding mismatch")
      yield* need(same(receipt.hops, row.result.hops.map(h => ({ stepKey: h.stepKey, decision: h.decision, rejection: h.rejection,
        trace: h.result.execution.trace?.traceContent ?? null, assessment: h.result.assessment,
        policyBefore: h.result.execution.selection.policyKey, policyAfter: h.result.readback?.atom.key ?? null }))), "Saved actions/assessments differ from native receipt")
      const current = new Map(row.before.map(s => [s.key.atomUid, structuredClone(s.policy)]))
      for (let index = 0; index < row.result.hops.length; index++) {
        const h = row.result.hops[index], trace = h.result.execution.trace, wireId = row.wireIds[index], step = h.stepKey.atomUid.slice(5), selection = h.result.execution.selection
        yield* need(!!trace && !seenWire.has(wireId) && permittedStep(c, step), "Missing/duplicate call or source split leakage")
        seenWire.add(wireId)
        const stored = yield* native(trace.traceContent), request = yield* native(stored.requestContent), response = yield* native(stored.responseContent)
        yield* need(request.presentation === p.presentation, "Unexpected presentation version")
        const wire = yield* native(stored.transport.request), reply = yield* native(stored.transport.response)
        const expectedOptions = evidenceChoices(stepFor(p.nodes.find(n => n.id === step)), sources, allowedResources(c))
        const format = r.evidenceActionUncertaintyFormat
        yield* need(request.uncertaintyFormat === format && same(request.predictionOptions, expectedOptions) &&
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
        yield* need((Either.isLeft(integrity) ? integrity.left.code : null) === h.rejection && actionOutcome.actionIntegrity === (h.rejection ?? "VALID"), "Action integrity differs from activated source replay")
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
    }), true)
    yield* need(rowTokens === row.tokens && rowTokens === short.tokens, "Episode cost mismatch")
    tokens += rowTokens
    if (row.mode === "TRAIN") expectedObservations.push({ caseId: row.caseId, question: c.question,
      hops: row.result.hops.map(h => ({ step: h.stepKey, action: h.decision, assessment: h.result.assessment,
        prediction: h.result.execution.trace?.prediction ?? null, selectedOperator: h.result.execution.selection.candidateId })) })
    replayRows.push({ ...short, correct })
  }
  yield* need(updates > 0 && policyHash(pre.snapshots.frozen) !== policyHash(pre.snapshots.learned), "No measured W update")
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
  const result = summarize(replayRows.filter(row => row.caseId.startsWith("test-")))
  const report = p.contract === controlledProtocol.contract ? { ...result, scope: controlledProtocol.inferenceBoundary } : result
  yield* need(same(report, summary.report), "Summary differs from recomputed outcomes")
  return { status: "PASS", updates, calls: seenWire.size, tokens, duplicateResult, storesUnchanged: true, ...report }
})
