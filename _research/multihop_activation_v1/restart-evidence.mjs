/** Offline checks for this study's two training questions and three paired audit questions. */
import assert from "node:assert/strict"

export function studyEpisodes(cases, parentRows, restartRows) {
  const train = cases.filter(c => c.split === "train")
  const test = cases.filter(c => c.split === "test")
  assert.equal(cases.length, 5, "fixed five-question study")
  assert.equal(new Set(cases.map(c => c.id)).size, 5, "duplicate plan case")
  assert.equal(train.length, 2)
  assert.equal(test.length, 3)
  const schedule = (arm, items, mode) => items.map(c => ({arm, caseId: c.id, mode}))
  const parent = [...schedule("frozen", test, "AUDIT"), ...schedule("trained", train, "TRAIN")]
  const restarted = schedule("trained", test, "AUDIT")
  const ids = rows => rows.map(({arm, caseId}) => [arm, caseId])
  assert.deepEqual(ids(parentRows), ids(parent), "parent cohort differs from the plan")
  assert.deepEqual(ids(restartRows), ids(restarted), "restart cohort differs from the plan")
  return [...parent, ...restarted]
}

export function checkWorker(start, restart, required) {
  assert.equal(restart.freshProcess, true)
  if (!required && start.pid === undefined && restart.pid === undefined && restart.spawnedPid === undefined && restart.parentPid === undefined)
    return "LEGACY_NO_PROCESS_WITNESS"
  assert.ok([start.pid, restart.pid, restart.spawnedPid, restart.parentPid].every(
    id => Number.isSafeInteger(id) && id > 0), "missing process witness")
  assert.notEqual(start.pid, restart.pid, "audit did not run in a distinct process")
  assert.equal(start.pid, restart.parentPid, "audit parent differs from the study process")
  assert.equal(restart.pid, restart.spawnedPid, "reported audit pid differs from spawned child")
  return "MATCHED_PARENT_AND_CHILD"
}

function lineage(key) {
  assert.ok([key.schemaVersion, key.lineageId, key.atomUid].every(s => typeof s === "string" && s.length > 0))
  assert.ok(Number.isSafeInteger(key.revisionId) && key.revisionId >= 0)
  return JSON.stringify([key.schemaVersion, key.lineageId, key.atomUid])
}

export function checkPolicyReuse(hops, processEvidence) {
  const latest = new Map()
  const initial = new Map()
  const reused = new Map()
  let admissions = 0, successorReads = 0, initialReadsAfterRestart = 0
  for (const {arm, mode, selected, successor} of hops) {
    const id = lineage(selected.key)
    assert.match(selected.sha256, /^[0-9a-f]{64}$/)
    assert.ok((arm === "trained" && (mode === "TRAIN" || mode === "AUDIT")) ||
      (arm === "frozen" && mode === "AUDIT"), "unexpected run phase")
    const trained = arm === "trained" ? latest.get(id) : undefined
    if (trained) {
      assert.deepEqual(selected, trained, "selected policy differs from latest admitted key/content")
    } else {
      assert.equal(selected.key.revisionId, 0, "expected the initialized policy")
      if (initial.has(id)) assert.equal(initial.get(id), selected.sha256, "initial policy differs across visits or arms")
      initial.set(id, selected.sha256)
    }
    if (mode === "AUDIT") {
      assert.equal(successor, null, "audit must not admit a successor")
      if (arm === "trained") {
        if (trained) { successorReads++; reused.set(id, selected) }
        else initialReadsAfterRestart++
      }
    } else if (successor !== null) {
      assert.equal(lineage(successor.key), id, "successor changed policy lineage")
      assert.equal(successor.key.revisionId, selected.key.revisionId + 1, "nonconsecutive successor")
      assert.match(successor.sha256, /^[0-9a-f]{64}$/)
      latest.set(id, successor)
      admissions++
    }
  }
  const status = !admissions ? "NO_ADMITTED_UPDATE" : !successorReads ? "NO_TRAINED_POLICY_READ"
    : processEvidence === "MATCHED_PARENT_AND_CHILD" ? "RESTARTED_SUCCESSOR_READ" : "MATCH_WITHOUT_PROCESS_WITNESS"
  return {status, admissions, successorReads, initialReadsAfterRestart, reusedLineages: reused.size, reusedPolicies: [...reused.values()]}
}
