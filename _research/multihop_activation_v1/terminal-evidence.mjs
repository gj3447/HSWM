/** Secondary endpoint for the authored question-directed study. Never used in model input or training. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"

export const terminalProfile = "authored-literal-chain/v1"
const programId = "urn:hswm:evidence-study:terminal:v1:program"
const sha = value => createHash("sha256").update(value).digest("hex")

export function compileTerminalCriteria(graph, cases, nodes) {
  assert.deepEqual(graph["@context"], {"@vocab":"urn:hswm:evidence-study:terminal:v1:",
    declaredJudge:{"@type":"@id"},hasCase:{"@type":"@id"},requires:{"@type":"@id"}}, "unexpected criterion vocabulary")
  const records = new Map(graph["@graph"].map(row => [row["@id"], row]))
  assert.equal(records.size, graph["@graph"].length, "duplicate criterion identity")
  const program = records.get(programId)
  assert.equal(program?.["@type"], "TerminalProgram")
  assert.equal(program.declaredJudge, "bhgman:trinity:son")
  const sources = new Map(nodes.map(n => [n.id, n.source]))
  assert.equal(sources.size, nodes.length, "duplicate corpus source")
  const result = new Map()
  const planned = new Map(cases.map(c => [c.id, c]))
  assert.equal(planned.size, cases.length)
  for (const id of program.hasCase) {
    const row = records.get(id)
    const c = planned.get(row?.caseId)
    assert.ok(c && !result.has(c.id) && row["@type"] === "TerminalCase", "invalid or duplicate case binding")
    assert.equal(row.evidenceMode, c.answer === null ? "AVAILABLE_FOR_ABSTENTION" : "CITED_FOR_ANSWER")
    const facts = row.requires.map(ref => {
      const fact = records.get(ref)
      assert.equal(fact?.["@type"], "LiteralPremise", "unknown required premise")
      const source = sources.get(fact.sourceId)
      assert.ok(typeof source === "string" && sha(source) === fact.sourceSha256, "criterion source revision differs")
      assert.ok(typeof fact.fragment === "string" && fact.fragment.trim() && source.includes(fact.fragment),
        "required fragment absent from pinned source")
      return fact
    })
    assert.deepEqual(facts.map(f => f.sourceId).sort(), [...c.route].sort(), "incomplete required source chain")
    result.set(c.id, {answer:c.answer, facts})
  }
  assert.equal(result.size, cases.length, "missing case criterion")
  return result
}

/** Resolve the terminal request's evidence roles against the native visit keys and the pinned corpus. */
export function bindTerminalSources(frames, visited, corpus, sourceKey) {
  const byId = new Map()
  for (const v of visited) {
    assert.ok(!byId.has(v.sourceId) && corpus.has(v.sourceId), "unrecognized or duplicate visited source")
    assert.deepEqual(v.key, sourceKey(v.sourceId), "visited source identity differs")
    assert.equal(sha(corpus.get(v.sourceId)), v.sha256, "visited source revision differs")
    byId.set(v.sourceId, v)
  }
  const presented = new Map()
  for (const frame of frames) {
    const roles = frame.roles.filter(r => r.role === "evidence")
    assert.equal(roles.length, 1, "expected one evidence participant per frame")
    const r = roles[0]
    const v = visited.find(v => v.key.atomUid === r.key.atomUid)
    assert.ok(v, "evidence role was not visited")
    assert.deepEqual(r.key, v.key)
    assert.equal(r.contentSha256, v.sha256)
    assert.equal(r.contentUtf8, corpus.get(v.sourceId))
    presented.set(v.sourceId, r.contentUtf8)
  }
  assert.equal(presented.size, byId.size, "visited evidence absent from final request")
  return presented
}

export function verifiedTerminalAction(receipt, request, prediction, renderedPrompt, corpus, sourceKey) {
  assert.equal(renderedPrompt, request.prompt, "frames do not reproduce the verified wire prompt")
  const action = JSON.parse(prediction)
  const last = receipt.hops.at(-1)
  assert.equal(last?.rejection, null)
  assert.deepEqual(action, last.decision, "terminal action differs from native receipt")
  return {action, presented:bindTerminalSources(request.assembly.payload.frames, receipt.visited, corpus, sourceKey)}
}

export function gradeTerminal(rule, status, answer, action, presented) {
  const scalarCorrect = rule.answer === null ? status === "ABSTAINED" : status === "ANSWERED" && answer === rule.answer
  assert.ok(["ANSWERED","ABSTAINED","HELD","INVALID_ACTION","CYCLE","HOP_BUDGET","EVIDENCE_BUDGET"].includes(status),
    "unknown native terminal status")
  let reason = "NO_TERMINAL_ACTION", missing = []
  if (status === "ANSWERED") {
    assert.equal(action?.action, "ANSWER")
    assert.equal(action.answer, answer, "native answer differs from actual final action")
    assert.ok(Array.isArray(action.citations) && action.citations.length > 0)
    for (const c of action.citations) {
      assert.ok(typeof c.quote === "string" && c.quote.trim() && presented.get(c.sourceId)?.includes(c.quote),
        "terminal citation is not bound to a presented source")
    }
    missing = rule.facts.filter(f => !action.citations.some(c => c.sourceId === f.sourceId && c.quote.includes(f.fragment)))
      .map(f => f["@id"])
    reason = !scalarCorrect ? "WRONG_ANSWER" : missing.length ? "INCOMPLETE_LITERAL_CHAIN" : "COMPLETE_LITERAL_CHAIN"
  } else if (status === "ABSTAINED") {
    assert.ok(action?.action === "ABSTAIN" && typeof action.reason === "string" && action.reason.trim())
    missing = rule.facts.filter(f => !presented.get(f.sourceId)?.includes(f.fragment)).map(f => f["@id"])
    reason = !scalarCorrect ? "UNNECESSARY_ABSTENTION" : missing.length ? "BOUNDARY_NOT_OBSERVED" : "APPROPRIATE_ABSTENTION"
  }
  return {scalarCorrect, qualifiedCorrect:reason === "COMPLETE_LITERAL_CHAIN" || reason === "APPROPRIATE_ABSTENTION",
    reason, missingFactIds:missing}
}

export function pairTerminalScores(cases, rows) {
  const tests = cases.filter(c => c.split === "test")
  const audit = rows.filter(r => r.mode === "AUDIT")
  assert.equal(audit.length, tests.length * 2, "incomplete audit matrix")
  const paired = tests.map(c => {
    const score = arm => {
      const hits = audit.filter(r => r.caseId === c.id && r.arm === arm)
      assert.equal(hits.length, 1, "missing or duplicated case/arm")
      return hits[0].score
    }
    return {caseId:c.id, frozen:score("frozen"), trained:score("trained")}
  })
  const compare = field => ({
    frozen:paired.filter(p => p.frozen[field]).length, trained:paired.filter(p => p.trained[field]).length,
    gained:paired.filter(p => !p.frozen[field] && p.trained[field]).map(p => p.caseId),
    lost:paired.filter(p => p.frozen[field] && !p.trained[field]).map(p => p.caseId),
  })
  return {total:paired.length, scalar:compare("scalarCorrect"), qualified:compare("qualifiedCorrect"), cases:paired}
}


export function openTerminalCriteria(snapshot, cases, nodes, evaluatorSha256) {
  if (snapshot === undefined) return null
  assert.equal(snapshot.profile, terminalProfile)
  assert.equal(snapshot.evaluatorSha256, evaluatorSha256, "terminal evaluator revision differs")
  assert.equal(sha(snapshot.jsonld), snapshot.sha256, "terminal criterion bytes differ")
  return compileTerminalCriteria(JSON.parse(snapshot.jsonld), cases, nodes)
}
