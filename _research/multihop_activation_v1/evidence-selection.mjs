/** Replay the two source-pinned W updates, then cross policy revision with read mode at the native assembly boundary. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { Effect } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"

const [archive, snapshots, pkg, sourceRevision, protocolSha256] = process.argv.slice(2)
const sha = bytes => createHash("sha256").update(bytes).digest("hex")
const take = value => { if (value._tag === "Left") throw value.left; return value.right }
function pinned(file, digest) {
  assert.match(digest, /^[a-f0-9]{64}$/)
  const bytes = readFileSync(file)
  assert.equal(sha(bytes), digest, "incorrect SHA-256 for " + basename(file))
  return bytes
}
const receiptPin = "57c0d350b5aed25e8ffdb5c99d0d143c5fcb9b4d13cc967dd45285d289254d66"
const receipt = JSON.parse(pinned(resolve(import.meta.dirname, "../../evidence/hswm_live_w_2026-12-09", receiptPin + ".json"), receiptPin))
const study = JSON.parse(pinned(join(archive, "plan.json"), receipt.plan_sha256))
const nativePrefix = "urn:hswm:kg:node:sym:Concept:hswm-live-w-20261209-"
const ids = ["test-luma-signal", "test-neri-cargo", "test-missing"]
const modes = ["EXPLOIT", "EXPLORE"]
const arms = ["frozen", "trained"]
assert.deepEqual(study.cases.filter(c => c.split === "test").map(c => c.id), ids)
const modules = ["canonical-atom-v2-durable-runtime", "canonical-atom-v2-content-bound", "semantic-context-evidence-example",
  "semantic-context-domain", "semantic-context-runtime", "semantic-context-activation-domain",
  "semantic-context-activation-runtime", "semantic-context-presentation-domain", "effect-posix-filesystem"]
const kernel = new Map()
function verifyModule(file) {
  if (kernel.has(file)) return
  const pins = study.pins.filter(p => p.path.endsWith("/src/hswm/effect-runtime/dist/" + basename(file)))
  assert.equal(pins.length, 1, "missing or ambiguous original module pin: " + basename(file))
  const bytes = pinned(file, pins[0].sha256)
  kernel.set(file, pins[0].sha256)
  for (const [, relative] of bytes.toString().matchAll(/(?:from\s*|import\s*|import\(\s*)["'](\.[^"']+\.js)["']/g))
    verifyModule(resolve(dirname(file), relative))
}
const files = modules.map(n => join(pkg, "dist", n + ".js"))
files.forEach(verifyModule)
const r = Object.assign({}, ...await Promise.all(files.map(f => import(pathToFileURL(f)))))
const schemaBytes = take(r.canonicalAtomV2SchemaContentBytes(r.evidenceExampleSchema))
const schemaSha = take(r.decodeCanonicalAtomV2SchemaContent(schemaBytes)).binding.content.sha256
const review = (arm, body) => Effect.runPromise(Effect.gen(function* () {
  return yield* body(yield* r.CanonicalAtomV2DurableRuntime)
}).pipe(Effect.provide(r.makeCanonicalAtomV2DurableRuntimeFileLayer(join(snapshots, arm), "evidence-study", schemaBytes,
  [{ authorizationRef: "traversal-example", schemaVersion: r.evidenceExampleSchema.schemaVersion,
     schemaContentSha256: schemaSha, scopes: ["isolated-example"] }])), Effect.provide(r.NodePosixFileSystemLive)))

const object = (arm, hash) => JSON.parse(pinned(join(snapshots, arm, "objects", hash), hash))
function observation(arm, ep) {
  assert.equal(ep.hops.length, 1)
  const [hop] = ep.hops
  const traversal = object(arm, ep.traversal_sha256)
  assert.equal(traversal.hops.length, 1)
  assert.equal(traversal.hops[0].trace.sha256, hop.trace_sha256)
  const trace = object(arm, hop.trace_sha256)
  const request = object(arm, trace.requestContent.sha256)
  const sel = request.assembly.selection
  assert.equal(sel.policyContent.sha256, hop.policy_sha256)
  assert.equal(sel.candidateId, hop.operator)
  assert.equal(trace.selectionSha256, r.contextHash(sel))
  assert.equal(trace.transport.request.sha256, hop.wire_request)
  assert.equal(object(arm, hop.wire_request).messages[0].content, request.prompt)
  assert.equal(sel.planSha256, hop.plan_sha256)
  return { hop, request, sel }
}

const updates = []
assert.deepEqual(receipt.updates.map(u => u.case_id), ["train-luma-cargo", "train-neri-signal"])
for (const [i, u] of receipt.updates.entries()) {
  const ep = receipt.episodes.find(e => e.case_id === u.case_id && e.arm === "trained" && e.mode === "TRAIN")
  const { sel, hop } = observation("trained", ep)
  const outcome = object("trained", u.outcome_sha256)
  assert.equal(outcome.traceContent.sha256, hop.trace_sha256)
  assert.equal(outcome.selectionSha256, r.contextHash(sel))
  assert.equal(outcome.candidateId, sel.candidateId)
  assert.equal(outcome.reward, u.reward)
  assert.equal(u.reward, 0)
  assert.deepEqual(outcome.policyKey, sel.policyKey)
  assert.equal(sel.policyContent.sha256, u.prior_sha256)
  assert.equal(sel.policyKey.revisionId, i)
  if (i > 0) assert.equal(u.prior_sha256, receipt.updates[i - 1].successor_sha256)
  const next = take(r.updateActivation(object("trained", u.prior_sha256), sel.candidateId, sel.features, u.reward, u.outcome_sha256))
  assert.equal(r.contextHash(next), u.successor_sha256)
  assert.deepEqual(next, object("trained", u.successor_sha256))
  updates.push({ "prov:wasDerivedFrom": { "@id": nativePrefix + "update-" + i }, caseId: u.case_id, prior: u.prior_sha256, successor: u.successor_sha256,
    reward: outcome.reward, outcomeSha256: u.outcome_sha256, traceSha256: hop.trace_sha256 })
}
const pins = { frozen: updates[0].prior, trained: updates[1].successor }
const records = new Map()
const rows = []
const ns = "urn:hswm:evidence-selection:v1:"
for (const arm of arms) await review(arm, runtime => Effect.gen(function* () {
  const state = (yield* runtime.snapshot).canonical
  const stepAtom = state.atoms.find(a => a.key.atomUid === "step:root" && a.lifecycle === "ADMITTED")
  const step = object(arm, stepAtom.content.sha256)
  for (const id of ids) {
    const ep = receipt.episodes.find(e => e.case_id === id && e.arm === arm && e.mode === "AUDIT")
    const { hop, request, sel } = observation(arm, ep)
    assert.equal(ep.state_before, ep.state_after)
    assert.equal(ep.state_before, state.revision)
    assert.equal(sel.policyContent.sha256, pins[arm])
    const question = study.cases.find(c => c.id === id).question
    const event = r.contextJson({ question, hop: 0, remainingHops: study.maximumHops, previous: null })
    const plan = yield* r.prepareSemanticContext(runtime, { ...step.spec, event })
    assert.equal(plan.planSha256, hop.plan_sha256)
    const features = { encoderRevision: r.evidenceExampleConfig.encoderRevision, eventSha256: r.contextHash(event),
      values: [1, Math.min(question.length / 4096, 1), 0, step.edges.length / 8] }
    assert.deepEqual(sel.features, features)
    const decisions = {}
    for (const mode of modes) {
      const { selection, assembly } = yield* r.assembleContextActivation(runtime, plan, { mode, features, policyKey: sel.policyKey })
      if (mode === "EXPLOIT") { assert.deepEqual(selection, sel); assert.deepEqual(assembly, request.assembly) }
      const prompt = take(r.renderContextPrompt(assembly, request.presentation))
      if (mode === "EXPLOIT") assert.equal(prompt, request.prompt)
      const choice = selection.candidateId
      assert.deepEqual(assembly.payload.frames.map(f => f.relation.key.atomUid), ["rule:root:required", "rule:root:" + choice])
      const [direct, chain] = selection.scores
      assert.deepEqual([direct.candidateId, chain.candidateId], ["direct", "chain"])
      const row = { "@id": ns + [id, arm, mode].join("-"), "@type": "Selection",
        "prov:wasDerivedFrom": { "@id": nativePrefix + "hop-" + id + "-" + arm + "-0" },
        caseId: id, arm, mode, revision: sel.policyKey.revisionId, policySha256: pins[arm], candidate: choice,
        planSha256: plan.planSha256, featureSha256: r.contextHash(features), scopeSha256: r.activationScopeHash(plan),
        scoreSha256: r.contextHash(selection.scores), promptSha256: sha(prompt), originalTraceSha256: hop.trace_sha256,
        originalRequestSha256: hop.wire_request }
      rows.push(row)
      decisions[mode] = { choice, scores: selection.scores, meanGap: chain.mean - direct.mean, scoreGap: chain.score - direct.score }
    }
    records.set(arm + "/" + id, { plan, features, decisions })
  }
}))

const policy = Object.fromEntries(arms.map(arm => [arm, object(arm, pins[arm])]))
for (const id of ids) {
  const fixed = records.get("frozen/" + id), learned = records.get("trained/" + id)
  assert.deepEqual(fixed.features, learned.features)
  assert.equal(r.activationScopeHash(fixed.plan), r.activationScopeHash(learned.plan))
  for (const mode of modes) {
    for (const arm of ["frozen", "trained", "frozen"]) {
      const replay = take(r.chooseActivation(fixed.plan, policy[arm], fixed.features, mode))
      const actual = records.get(arm + "/" + id).decisions[mode]
      assert.deepEqual(replay.scores, actual.scores)
      assert.equal(replay.candidateId, actual.choice)
    }
  }
}
const conditions = []
for (const arm of arms) for (const mode of modes) {
  const d = ids.map(id => records.get(arm + "/" + id).decisions[mode])
  conditions.push({ arm, mode, cases: d.length, chain: d.filter(x => x.choice === "chain").length,
    meanGapMin: Math.min(...d.map(x => x.meanGap)), meanGapMax: Math.max(...d.map(x => x.meanGap)),
    scoreGapMin: Math.min(...d.map(x => x.scoreGap)), scoreGapMax: Math.max(...d.map(x => x.scoreGap)) })
}
const contrast = (controlArm, controlMode, treatmentArm, treatmentMode) => {
  const pairs = ids.map(id => [records.get(controlArm + "/" + id).decisions[controlMode].choice,
    records.get(treatmentArm + "/" + id).decisions[treatmentMode].choice])
  return { controlArm, controlMode, treatmentArm, treatmentMode, toChain: pairs.filter(([x,y]) => x === "direct" && y === "chain").length,
    toDirect: pairs.filter(([x,y]) => x === "chain" && y === "direct").length, same: pairs.filter(([x,y]) => x === y).length }
}
console.log(JSON.stringify({ "@context": { "@vocab": ns, prov: "http://www.w3.org/ns/prov#" }, "@id": ns + "run", "@type": "prov:Activity",
  "prov:used": [receiptPin, protocolSha256, ...Object.values(pins)].map(p => ({ "@id": "urn:sha256:" + p })),
  sourceRevision, protocolSha256, receiptSha256: receiptPin, studySha256: receipt.plan_sha256,
  selectorSha256: kernel.get(join(pkg, "dist/semantic-context-activation-domain.js")),
  scope: "ROOT_OPERATOR_AND_ASSEMBLED_PROMPT_ON_THREE_ARCHIVED_QUESTIONS", newModelCalls: 0, sharedWrites: 0,
  updates, selections: rows, conditions,
  contrasts: [...modes.map(mode => contrast("frozen", mode, "trained", mode)),
              ...arms.map(arm => contrast(arm, "EXPLOIT", arm, "EXPLORE"))] }, null, 2))
