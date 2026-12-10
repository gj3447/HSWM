/** Read immutable native observations and exact transport bytes. No provider operations. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { renderContextPrompt } from "../../src/hswm/effect-runtime/dist/semantic-context-presentation-domain.js"
import { contextHash } from "../../src/hswm/effect-runtime/dist/semantic-context-domain.js"
import { evidenceExampleKey } from "../../src/hswm/effect-runtime/dist/semantic-context-evidence-example.js"
import { inspectEvidenceAction } from "../../src/hswm/effect-runtime/dist/semantic-context-evidence-domain.js"
import { gradeTerminal, verifiedTerminalAction } from "./terminal-evidence.mjs"

export const digest = bytes => createHash("sha256").update(bytes).digest("hex")
export const readJson = path => JSON.parse(readFileSync(path))
export function pinned(path, sha) {
  assert.match(sha, /^[0-9a-f]{64}$/)
  const raw = readFileSync(path)
  assert.equal(digest(raw), sha, "source digest mismatch: " + path)
  return raw
}
const take = value => { if (value._tag === "Left") throw value.left; return value.right }

export function verifyRuns(root, registration, design, schedule, study, criteria, references) {
  const index = readJson(join(root, "finished.json"))
  assert.deepEqual(index.schedule, schedule)
  assert.equal(index.registrationSha256, digest(readFileSync(join(root, "registration.json"))))
  assert.equal(index.episodes.length, schedule.length)
  const nodes = new Map(study.nodes.map(n => [n.id, n]))
  const corpus = new Map(study.nodes.map(n => [n.id, n.source]))
  const object = hash => JSON.parse(pinned(join(root, "store/objects", hash), hash))
  if (registration.kind === "live") {
    const grant = readJson(join(root, "access.json"))
    assert.equal(grant.registrationSha256, index.registrationSha256)
    assert.equal(readJson(join(root, "model.json")).model, registration.model)
  }
  const rows = []
  const runId = "urn:hswm:entry-action:run:" + digest(readFileSync(join(root, "finished.json")))
  let count = 0, totalTokens = 0, missingUsage = 0
  for (const [i, { caseId, mode }] of schedule.entries()) {
    const ep = readJson(join(root, "episode-" + i + ".json"))
    assert.equal(index.episodes[i], digest(readFileSync(join(root, "episode-" + i + ".json"))))
    assert.equal(ep.caseId, caseId); assert.equal(ep.entryMode, mode)
    assert.equal(ep.stateBefore, index.initialState); assert.equal(ep.stateAfter, index.initialState)
    const c = study.cases.find(c => c.id === caseId)
    const receipt = object(ep.traversalSha256)
    assert.equal(receipt.mode, "AUDIT"); assert.equal(receipt.auditEntryMode, mode)
    assert.equal(receipt.questionSha256, contextHash(c.question))
    assert.equal(receipt.maximumHops, design.maximumHops)
    assert.ok(receipt.hops.length > 0 && receipt.hops.length <= design.maximumHops)
    let action = null, presented = new Map(), next = "root", previous = null
    const reads = [], visitedEvidence = []
    for (const [hop, h] of receipt.hops.entries()) {
      const visited = receipt.visited[hop]
      assert.equal(visited.sourceId, next); assert.deepEqual(h.stepKey, evidenceExampleKey("step:" + next))
      assert.deepEqual(visited.key, evidenceExampleKey("source:" + next))
      assert.equal(visited.sha256, digest(corpus.get(next)))
      visitedEvidence.push({ sourceId:next, sha256:visited.sha256, text:corpus.get(next) })
      const trace = object(h.trace.sha256), request = object(trace.requestContent.sha256)
      const response = object(trace.responseContent.sha256), selection = request.assembly.selection
      const rawInput = pinned(join(root, "wire-" + (++count) + ".request"), trace.transport.request.sha256)
      const rawReply = pinned(join(root, "wire-" + count + ".response"), trace.transport.response.sha256)
      const wire = JSON.parse(rawInput), reply = JSON.parse(rawReply)
      assert.equal(wire.model, registration.model)
      assert.equal(wire.max_tokens, design.maximumOutputTokens)
      assert.deepEqual(wire.messages, [{ role:"user", content:request.prompt }])
      if (registration.kind !== "scripted") assert.equal(reply.model, registration.model)
      if (Number.isSafeInteger(reply.usage?.total_tokens) && reply.usage.total_tokens > 0) totalTokens += reply.usage.total_tokens
      else missingUsage++
      assert.deepEqual(JSON.parse(reply.choices[0].message.content), response)
      assert.equal(trace.prediction, response.prediction)
      assert.equal(trace.selectionSha256, contextHash(selection))
      assert.equal(trace.assemblySha256, request.assembly.assemblySha256)
      assert.deepEqual(h.policyBefore, selection.policyKey); assert.equal(h.policyAfter, null)
      assert.deepEqual(selection.policyKey, evidenceExampleKey("policy:" + next, hop === 0 ? 2 : 0))
      assert.equal(selection.mode, hop === 0 ? mode : design.laterMode)
      assert.equal(request.presentation, design.presentation)
      const rendered = take(renderContextPrompt(request.assembly, request.presentation))
      assert.equal(rendered, request.prompt)
      assert.deepEqual(JSON.parse(request.assembly.payload.event), { question:c.question, hop,
        remainingHops:design.maximumHops-hop, previous })
      previous = h.trace.sha256
      if (hop === 0) {
        const reference = references.get(caseId + "/" + mode)
        assert.equal(selection.candidateId, reference.candidate)
        assert.equal(selection.policyContent.sha256, design.entryPolicySha256)
        assert.equal(digest(rendered), reference.promptSha256)
      }
      if (registration.kind === "live") {
        const tokens = readJson(join(root, "wire-" + count + ".tokens"))
        assert.ok(Number.isSafeInteger(tokens.count) && tokens.count > 0 && Number.isSafeInteger(tokens.max_model_len)
          && tokens.count + design.maximumOutputTokens <= tokens.max_model_len)
      }
      const checked = inspectEvidenceAction(response.prediction, nodes.get(next), visitedEvidence)
      if (checked._tag === "Left") {
        assert.equal(h.rejection, checked.left.code); assert.equal(h.decision, null)
        assert.equal(hop + 1, receipt.hops.length); assert.equal(receipt.status, "INVALID_ACTION")
      } else {
        assert.equal(h.rejection, null); assert.deepEqual(checked.right.action, h.decision)
        if (h.decision.action === "ANSWER" || h.decision.action === "ABSTAIN") {
          assert.equal(hop + 1, receipt.hops.length)
          assert.equal(receipt.status, h.decision.action === "ANSWER" ? "ANSWERED" : "ABSTAINED")
        }
      }
      const chosenEdge = h.decision?.action === "FOLLOW" && h.rejection === null
        ? nodes.get(next).edges.find(e => e.id === h.decision.edgeId) : null
      if (hop + 1 < receipt.hops.length) { assert.ok(chosenEdge); next = chosenEdge.resource }
      if (hop + 1 === receipt.hops.length && ["ANSWERED","ABSTAINED"].includes(receipt.status))
        ({ action, presented } = verifiedTerminalAction(receipt, request, response.prediction, rendered, corpus, evidenceExampleKeyForSource))
      reads.push({ "@id":runId + "-" + i + "-hop-" + hop, "@type":"ObservedRead", ordinal:hop+1, step:visited.sourceId, mode:selection.mode, candidate:selection.candidateId,
        observedAction:h.decision?.action ?? "INVALID", ...(chosenEdge ? { edgeId:chosenEdge.id } : {}),
        policySha256:selection.policyContent.sha256, traceSha256:h.trace.sha256,
        promptSha256:digest(rendered), requestSha256:trace.transport.request.sha256, responseSha256:trace.transport.response.sha256 })
    }
    const score = gradeTerminal(criteria.get(caseId), receipt.status, receipt.answer, action, presented)
    const first = receipt.hops[0]
    const firstMove = c.answer === null ? null : first.decision?.action === "FOLLOW" && first.rejection === null
      && receipt.visited[1]?.sourceId === c.route[1]
    rows.push({ "@id":runId + "-" + i, "@type":"Episode",
      "prov:wasDerivedFrom":{"@id":references.get(caseId + "/" + mode)["@id"]}, caseId, entryMode:mode, firstMove, qualified:score.qualifiedCorrect, reason:score.reason,
      terminalStatus:receipt.status, traversalSha256:ep.traversalSha256, reads })
  }
  assert.equal(count, index.calls)
  assert.ok(count <= design.maximumCalls)
  const files = readdirSync(root)
  for (const kind of ["request","response","tokens"]) {
    const expected = kind === "tokens" && registration.kind !== "live" ? 0 : count
    assert.equal(files.filter(f => f.startsWith("wire-") && f.endsWith("." + kind)).length, expected)
  }
  const recorded = registration.kind === "replay"
  const arms = recorded ? [design.control] : [design.control, design.treatment]
  const totals = arms.map(mode => {
    const subset = rows.filter(r => r.entryMode === mode)
    return { mode, answerable:subset.filter(r => r.firstMove !== null).length, firstMoves:subset.filter(r => r.firstMove).length,
      qualifiedAnswers:subset.filter(r => r.firstMove !== null && r.qualified).length,
      appropriateAbstentions:subset.filter(r => r.firstMove === null && r.reason === "APPROPRIATE_ABSTENTION").length }
  })
  const { decision, contrasts } = judgeEntryAudit(registration.kind, rows, design, study.cases)
  return { "@context":{"@vocab":"urn:hswm:entry-action:v1:",prov:"http://www.w3.org/ns/prov#"},
    "@id":runId, "@type":"prov:Activity", "prov:used":[{"@id":design["@id"]},{"@id":"urn:sha256:" + registration.trinitySha256}],
    criteriaOwner:design.criteriaOwner, observationRole:design.observationRole, kind:registration.kind, decision,
    protocolSha256:registration.protocolSha256, sourceSelectionSha256:registration.selectionSha256,
    kernelSha256:registration.kernelSha256, entryPolicySha256:design.entryPolicySha256,
    stateSha256:index.initialState, responseCount:count, freshModelCalls:registration.kind === "live" ? count : 0,
    tokensWithReportedUsage:totalTokens, responsesWithoutUsage:missingUsage, sharedPolicyWrites:0, totals, contrasts, rows }
}

function evidenceExampleKeyForSource(id) { return evidenceExampleKey("source:" + id) }

export function judgeEntryAudit(kind, rows, design, cases) {
  if (kind !== "live") return { decision:"OFFLINE_NO_FRESH_PAIRED_RESULT", contrasts:null }
  const tests = cases.filter(c => c.split === "test")
  assert.equal(rows.length, tests.length * 2)
  let gains = 0, losses = 0, appropriate = 0
  for (const c of tests) {
    const read = mode => {
      const pair = rows.filter(r => r.caseId === c.id && r.entryMode === mode)
      assert.equal(pair.length, 1, "missing or duplicate paired result")
      return pair[0]
    }
    const before = read(design.control), after = read(design.treatment)
    if (c.answer !== null && !before.qualified && after.qualified) gains++
    if (before.qualified && !after.qualified) losses++
    if (c.answer === null && after.reason === "APPROPRIATE_ABSTENTION") appropriate++
  }
  const met = gains >= design.gate.minimumAnswerableQualifiedGains && losses <= design.gate.maximumQualifiedLosses
    && appropriate >= design.gate.requiredAppropriateAbstentions
  return { decision:met ? "PROCEED" : "HOLD", contrasts:{ answerableQualifiedGains:gains, qualifiedLosses:losses } }
}
