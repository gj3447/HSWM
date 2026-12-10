/** Per-hop feedback for the authored evidence study. Thresholds and required literal premises are bound by the plan. */
import assert from "node:assert/strict"
import { inspectEvidenceAction } from "../../src/hswm/effect-runtime/dist/semantic-context-evidence-domain.js"
import { evidenceExampleKey } from "../../src/hswm/effect-runtime/dist/semantic-context-evidence-example.js"
import { bindTerminalSources, gradeTerminal } from "./terminal-evidence.mjs"

export const sourceIdFeedback = "source-id/v1"
export const literalFeedback = "terminal-qualified/v1"

function originalCredit(c, id, action, nodes) {
  const index = c.route.indexOf(id)
  if (action.action === "ABSTAIN") return c.answer === null
  if (action.action === "FOLLOW") {
    const expected = c.route[index+1]
    return index >= 0 && nodes.find(n=>n.id===id)?.edges.find(e=>e.id===action.edgeId)?.next === expected && expected !== undefined
  }
  return action.action === "ANSWER" && c.answer !== null && action.answer === c.answer &&
    c.route.every(id=>action.citations?.some(q=>q.sourceId===id))
}

export function studyFeedback(profile, criterion, criterionSha256, c, nodes, execution, visited) {
  assert.ok(profile === sourceIdFeedback || profile === literalFeedback, "unknown study feedback profile")
  const id = execution.selection.policyKey.atomUid.slice("policy:".length)
  if (profile === sourceIdFeedback) {
    let correct = false
    try { correct = originalCredit(c,id,JSON.parse(execution.trace?.prediction ?? ""),nodes) } catch {}
    return {reward:Number(correct),observed:JSON.stringify({caseId:c.id,correct}),source:"AUTHORED_PER_HOP_REFERENCE_NOT_CAUSAL_CREDIT",continue:true}
  }
  assert.ok(criterion && /^[0-9a-f]{64}$/.test(criterionSha256), "terminal-qualified feedback requires a bound case criterion")
  const assessment = (correct, reason, missingFactIds=[]) => ({
    reward:Number(correct),source:literalFeedback,continue:true,
    observed:JSON.stringify({caseId:c.id,criteriaOwner:"bhgman:trinity:son",criterionSha256,correct,reason,missingFactIds})
  })
  if (!execution.trace) return assessment(false,"NO_EXECUTION")
  const step = nodes.find(n=>n.id===id)
  assert.ok(step, "selected policy has no study step")
  const frames = execution.assembly.payload.frames
  const corpus = new Map(nodes.map(n=>[n.id,n.source]))
  const actual = new Map()
  for (const frame of frames) {
    const roles = frame.roles.filter(r=>r.role==="evidence")
    assert.equal(roles.length,1,"expected one presented evidence role")
    const role = roles[0], sourceId = role.key.atomUid.slice("source:".length)
    actual.set(sourceId,{sourceId,key:role.key,sha256:role.contentSha256})
  }
  // During TRAIN the runtime already checked role membership. Offline audit supplies the independent visit receipt.
  const presented = bindTerminalSources(frames, visited ?? [...actual.values()], corpus, sourceId=>evidenceExampleKey("source:"+sourceId))
  const sources = [...actual.values()].map(v=>({...v,text:presented.get(v.sourceId)}))
  const inspected = inspectEvidenceAction(execution.trace.prediction, step, sources)
  if (inspected._tag === "Left") return assessment(false,inspected.left.code)
  const action = inspected.right.action
  if (action.action === "FOLLOW") {
    const correct = originalCredit(c,id,action,nodes)
    return assessment(correct, correct ? "EXPECTED_LOCAL_EDGE" : "WRONG_LOCAL_EDGE")
  }
  const score = gradeTerminal(criterion, action.action==="ANSWER" ? "ANSWERED" : "ABSTAINED",
    action.action==="ANSWER" ? action.answer : null,action,presented)
  return assessment(score.qualifiedCorrect,score.reason,score.missingFactIds)
}

/** Reconcile the monitor's grade with both the native action record and the feedback consumed by W. */
export function verifyHopFeedback(expected, assessment, actionOutcome, learned, trace, selection) {
  assert.deepEqual(actionOutcome.external,expected)
  assert.equal(actionOutcome.trace.sha256,trace.sha256)
  assert.equal(assessment.reward,expected.reward)
  assert.equal(assessment.source,expected.source)
  if (learned !== null) {
    assert.equal(learned.reward,expected.reward)
    assert.equal(learned.traceContent.sha256,trace.sha256)
    assert.deepEqual(learned.policyKey,selection.policyKey)
    assert.equal(learned.observed,assessment.observed)
    assert.equal(learned.source,expected.source)
  }
}
