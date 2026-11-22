import assert from "node:assert/strict"
import { test } from "node:test"
import { cases, protocol } from "./domain.mts"
import { schedule, validateProtocol } from "./guards.mts"
import { controlledProtocol, projectTrainingObservations, questionWithTrainingObservations, usesMatchedObservations, type TrainingObservation } from "./matched-observations.mts"

const rows = (): TrainingObservation[] => Array.from({ length: protocol.rounds }, (_, round) =>
  cases.filter(item => item.split === "train").map(item => ({
    caseId: item.id,
    question: item.question,
    hops: [
      { step: { atomUid: "step:root" }, selectedOperator: round === 0 ? "direct" : "premises",
        action: { action: "FOLLOW" as const, edgeId: item.sourceId ?? "" }, assessment: { reward: 1 } },
      { step: { atomUid: `step:${item.sourceId}` }, selectedOperator: round === 0 ? "direct" : "premises",
        action: { action: "ANSWER" as const, answer: "SUPPORTED", citations: [{ sourceId: "S8", quote: "raw previous output" }] },
        assessment: { reward: 0 } }
    ]
  }))
).flat()

test("matched observations carry the same ordered training attempts into each paired AUDIT arm", () => {
  const observation = projectTrainingObservations(rows())
  const decoded = JSON.parse(observation)
  assert.equal(decoded.examples.length, 6)
  assert.deepEqual(decoded.examples[0].rounds[1][0], ["root", "premises", "FOLLOW S8", 1])
  assert.equal(observation.includes("raw previous output"), false)
  const evaluation = cases.filter(item => item.split === "test")
  assert.ok(evaluation.every(item => questionWithTrainingObservations(item.question, observation).endsWith(observation)))
  assert.ok(["observations", "learned", "removed", "restored"].every(arm => usesMatchedObservations(controlledProtocol, arm, "test")))
  assert.equal(usesMatchedObservations(controlledProtocol, "frozen", "test"), false)
  assert.equal(usesMatchedObservations(controlledProtocol, "learned", "train"), false)
  assert.equal(usesMatchedObservations(protocol, "learned", "test"), false)
})

test("refuses altered ordering, held-out source, unsupported feedback and oversized model input", () => {
  const training = rows()
  assert.throws(() => projectTrainingObservations(training.slice(1)), /Incomplete/)
  assert.throws(() => projectTrainingObservations([training[1]!, training[0]!, ...training.slice(2)]), /Observation order/)
  const first = training[0]!
  const hop = first.hops[0]!
  assert.throws(() => projectTrainingObservations([
    { ...first, hops: [{ ...hop, step: { atomUid: "step:S21" } }] }, ...training.slice(1)
  ]), /outside the TRAIN/)
  assert.throws(() => projectTrainingObservations([
    { ...first, hops: [{ ...hop, assessment: { reward: null } }] }, ...training.slice(1)
  ]), /reward contract/)
  assert.throws(() => questionWithTrainingObservations("a question", "x".repeat(4096)), /question limit/)
})

test("the versioned protocol fixes the new exploration setting without changing the v3 contract", () => {
  assert.doesNotThrow(() => validateProtocol({ ...protocol, cases, schedule: schedule() }))
  assert.doesNotThrow(() => validateProtocol({ ...controlledProtocol, cases, schedule: schedule() }))
  assert.throws(() => validateProtocol({ ...controlledProtocol, explorationAlpha: 0.5, cases, schedule: schedule() }), /explorationAlpha/)
})
