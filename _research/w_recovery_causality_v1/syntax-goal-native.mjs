/** Cross-check the independent ridge calculation with the native selector in a numerical fixture. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { chooseActivation, initializeActivation, updateActivation } from "../../src/hswm/effect-runtime/dist/semantic-context-activation-domain.js"
import { contextHash } from "../../src/hswm/effect-runtime/dist/semantic-context-domain.js"

const take = result => {
  assert.equal(result._tag, "Right", JSON.stringify(result.left))
  return result.right
}
const receipt = JSON.parse(readFileSync(process.argv[2], "utf8"))
const training = receipt.cohort.training.toSorted((a, b) => a.ordinal - b.ordinal)
const config = {encoderRevision:"scaled/node-export-template-delegation/v1", featureNames:["bias","exportInCjs","exportInsideTemplate"], alpha:1}
// Only the numerical update/choice kernel is exercised. This scope does not claim the archived journal identity.
function inputs(t, source) {
  const event = JSON.stringify({sourceSha256:source, exportInCjs:1, importInCjs:0, returnInEsm:0, exportInsideTemplate:t})
  const spec = {event, mandatoryRelationUids:[], maximumContextBytes:65536, candidates:["bias","contextual"].map(id => ({
    id, summary:"Delegate to " + id, relationUids:["delegate:" + id]
  }))}
  const plan = {spec, bindings:[], planSha256:contextHash(["SCORE_ONLY",spec])}
  return {plan, features:{encoderRevision:config.encoderRevision, eventSha256:contextHash(event), values:[1,1,t]}}
}
const initial = take(initializeActivation(inputs(0, "score-fixture").plan, config))
let trainingMatches = 0, routeMatches = 0
for (const replay of receipt.feedbackReplays) {
  let policy = initial
  if (replay.arm !== "initial") {
    assert.match(replay.rewardBits, /^[01]{8}$/)
    for (const [i, row] of training.entries()) {
      const {plan, features} = inputs(row.insideTemplate, row.sourceSha256)
      if (replay.arm === "observed") {
        assert.equal(take(chooseActivation(plan, policy, features, "EXPLORE")).candidateId, row.branch)
        trainingMatches++
      }
      const reward = Number(replay.rewardBits[i])
      const feedback = replay.arm === "observed" ? row.feedbackSha256 : contextHash([replay.arm, row.feedbackSha256, reward])
      policy = take(updateActivation(policy, row.branch, features, reward, feedback))
    }
  }
  for (const row of receipt.cohort.audit) {
    const {plan, features} = inputs(row.insideTemplate, row.sourceSha256)
    const pick = take(chooseActivation(plan, policy, features, "EXPLOIT")).candidateId
    assert.equal(pick, row.insideTemplate ? replay.routeTemplate : replay.routeActive)
    if (replay.arm === "observed") assert.equal(pick, row.forecasts.learned.branch)
    routeMatches++
  }
}
const kernel = readFileSync(new URL("../../src/hswm/effect-runtime/dist/semantic-context-activation-domain.js", import.meta.url))
console.log(JSON.stringify({trainingMatches, routeMatches, kernelSha256:createHash("sha256").update(kernel).digest("hex")}))
