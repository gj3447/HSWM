/** Paired read-only audit of the first operator in the archived HSWM evidence graph. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, realpathSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { Effect } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js"
import { canonicalAtomV2SchemaContentBytes, decodeCanonicalAtomV2SchemaContent } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js"
import { evidenceExampleConfig, evidenceExampleKey, evidenceExampleSchema, evidenceExampleTarget } from "../../src/hswm/effect-runtime/dist/semantic-context-evidence-example.js"
import { executeEvidenceTraversal } from "../../src/hswm/effect-runtime/dist/semantic-context-evidence-runtime.js"
import { contextHash } from "../../src/hswm/effect-runtime/dist/semantic-context-domain.js"
import { NodePosixFileSystemLive } from "../../src/hswm/effect-runtime/dist/effect-posix-filesystem.js"
import { AdaptiveExecutorError } from "../../src/hswm/effect-runtime/dist/adaptive-executor.js"
import { fetchStudyBytes, studyModelRoot } from "./study-transport.mjs"
import { openTerminalCriteria } from "./terminal-evidence.mjs"
import { digest, pinned, readJson, verifyRuns } from "./entry-action-check.mjs"

const here = import.meta.dirname, repo = resolve(here, "../.."), pkg = join(repo, "src/hswm/effect-runtime")
const fromRepo = path => join(repo, path)
const model = "qwen3-4b-real", protocolSha256 = "7af4102e4746eeb3098fefff8891848a5ee0b125726b4cb721ddd674433e4a91"
const selectionSha256 = "703627550f16835c54ae4c08bc5fdb9179f423c98aca5b0275f9ee5b7c5f8a0a"
const liveReceiptSha256 = "57c0d350b5aed25e8ffdb5c99d0d143c5fcb9b4d13cc967dd45285d289254d66"
const source = pin => fromRepo("evidence/hswm_live_w_2026-12-09/" + pin)
const original = JSON.parse(pinned(source(liveReceiptSha256 + ".json"), liveReceiptSha256))
const selection = JSON.parse(pinned(source(selectionSha256 + ".jsonld"), selectionSha256))
const design = JSON.parse(pinned(join(here, "entry-action-protocol.jsonld"), protocolSha256))
const references = new Map(selection.selections.filter(r => r.arm === "trained").map(r => [r.caseId + "/" + r.mode, r]))
const trinitySha256 = "a5006e581378c67486a467ed42d26d7110902481f2a26a0b85bc4f84ba68bc3f"
const trinity = JSON.parse(pinned(fromRepo("ontology/development/HSWM_BHGMAN_TRINITY.v3.json"), trinitySha256))
for (const [slot, uid] of [["criteriaOwner","son"],["observationRole","spirit"]]) {
  const person = trinity.nodes.find(n => n.uid === "sym:Concept:hswm-bhgman-" + uid)
  assert.equal(person.properties.standard_graph_role, "BHG_PERSON")
  assert.equal(design[slot]["@id"], person.properties.external_uid)
}
const protocol = design.schedule["@list"]
const write = (file, bytes) => writeFileSync(file, bytes, { mode:0o600, flag:"wx" })
const save = (file, value) => write(file, JSON.stringify(value, null, 2) + "\n")
const hashFile = file => digest(readFileSync(file))
const take = value => { if (value._tag === "Left") throw value.left; return value.right }

function kernelHash() {
  const pins = new Map()
  function visit(file) {
    if (pins.has(file)) return
    const raw = readFileSync(file); pins.set(file, digest(raw))
    for (const [, target] of raw.toString().matchAll(/(?:from\s*|import\s*|import\(\s*)["'](\.[^"']+\.(?:js|mjs))["']/g)) {
      const path = resolve(dirname(file), target)
      if (!path.startsWith(pkg + "/node_modules/")) visit(path)
    }
  }
  visit(join(here, "entry-action.mjs")); visit(join(here, "entry-action-protocol.md")); visit(join(pkg, "package-lock.json"))
  return contextHash([...pins].map(([f,p]) => [f.slice(repo.length + 1), p]).sort(([a],[b]) => a.localeCompare(b)))
}
const schema = take(canonicalAtomV2SchemaContentBytes(evidenceExampleSchema))
const schemaSha = take(decodeCanonicalAtomV2SchemaContent(schema)).binding.content.sha256
const layer = root => makeCanonicalAtomV2DurableRuntimeFileLayer(join(root, "store"), "evidence-study", schema, [{
  authorizationRef:"traversal-example", schemaVersion:evidenceExampleSchema.schemaVersion, schemaContentSha256:schemaSha, scopes:["isolated-example"]
}])

function prepare(kind, root, archive, approvalRef) {
  assert.ok(["live","scripted","replay"].includes(kind))
  assert.equal(dirname(root), realpathSync(join(repo, ".hswm-local")))
  assert.ok(!existsSync(root), "a fresh private run directory is required")
  assert.ok(kind !== "live" || (typeof approvalRef === "string" && approvalRef.trim()), "a prior owner approval reference is required for live registration")
  assert.ok(kind === "live" || approvalRef === undefined)
  const plan = pinned(join(archive, "plan.json"), original.plan_sha256)
  const p = JSON.parse(plan)
  assert.equal(p.model, model); assert.equal(p.terminalCriteria.sha256, design.criterionSha256)
  mkdirSync(root, { mode:0o700 })
  write(join(root, "source-plan.json"), plan)
  // Preserve native journal slot/object hardlinks inside an independent copy.
  execFileSync("cp", ["-a", "--", join(archive, "trained"), join(root, "store")])
  const registration = { kind, root, model, protocolSha256, selectionSha256, trinitySha256, kernelSha256:kernelHash(),
    sourcePlanSha256:original.plan_sha256, createdAt:new Date().toISOString() }
  save(join(root, "registration.json"), registration)
  if (kind === "live") save(join(root, "access.json"), {
    approvalRef, registrationSha256:hashFile(join(root,"registration.json")), revoked:false,
    recipient:"designated gj3447 HSWM maintainer", visibility:"operator-local only",
    purpose:"One paired fixed-W entry-action audit on three authored questions",
    mappings:[
      {resource:"urn:hswm:evidence-study",workspace:"selected-hswm-project",representation:root,capability:"ISOLATED_AUDIT_COPY"},
      {resource:"urn:usl:context-sdk",workspace:"source-pinned archived study",representation:original.plan_sha256,capability:"READ_ARCHIVED_SYNTHETIC_NAVIGATION"},
      {resource:"urn:hswm:existing-model",workspace:"operator loopback",representation:studyModelRoot,capability:"MODELS_GET_1_TOKENIZE_18_GENERATE_18"}],
    expiresAt:new Date(Date.parse(registration.createdAt) + 2*3600_000).toISOString() })
  return { kind, registered:true, registrationSha256:hashFile(join(root,"registration.json")) }
}
function open(root) {
  const registration = readJson(join(root,"registration.json"))
  assert.equal(registration.root, realpathSync(root)); assert.equal(dirname(root), realpathSync(join(repo,".hswm-local")))
  assert.equal(registration.trinitySha256, trinitySha256)
  assert.equal(registration.model, model); assert.ok(["scripted","replay","live"].includes(registration.kind))
  assert.equal(registration.sourcePlanSha256, original.plan_sha256); assert.equal(registration.protocolSha256, protocolSha256)
  assert.equal(registration.selectionSha256, selectionSha256); assert.equal(registration.kernelSha256, kernelHash(), "registered execution code changed")
  const study = JSON.parse(pinned(join(root,"source-plan.json"), original.plan_sha256))
  assert.deepEqual(JSON.parse(study.terminalCriteria.jsonld)["@graph"].find(n=>n["@type"]==="TerminalProgram").declaredJudge, design.criteriaOwner["@id"])
  const criteria = openTerminalCriteria(study.terminalCriteria, study.cases, study.nodes, hashFile(join(here,"terminal-evidence.mjs")))
  assert.equal(study.terminalCriteria.sha256, design.criterionSha256)
  return {registration,study,criteria,schedule:registration.kind === "replay" ? protocol.filter(r => r.mode === design.control) : protocol}
}
function checkAccess(root, registration) {
  assert.equal(registration.kind, "live")
  const grant = readJson(join(root,"access.json"))
  assert.equal(grant.registrationSha256, hashFile(join(root,"registration.json")))
  assert.equal(grant.revoked, false)
  const expires = Date.parse(registration.createdAt) + 2*3600_000
  assert.equal(Date.parse(grant.expiresAt), expires)
  assert.ok(Date.now() >= Date.parse(registration.createdAt) && Date.now() < expires, "live study approval expired")
}
function scriptedAction(study, c, hop) {
  if (c.answer === null) return {action:"ABSTAIN",reason:"unlisted"}
  const id = c.route[hop], node = study.nodes.find(n => n.id === id)
  if (hop + 1 < c.route.length)
    return {action:"FOLLOW",edgeId:node.edges.find(edge => edge.resource === c.route[hop+1]).id}
  return {action:"ANSWER",answer:c.answer,citations:c.route.map(id => ({sourceId:id,quote:study.nodes.find(n => n.id === id).source}))}
}

async function run(root) {
  const {registration,study,schedule,criteria} = open(root)
  const live = registration.kind === "live"
  if (live) checkAccess(root, registration)
  save(join(root,"started.json"), {at:new Date().toISOString(),pid:process.pid})
  let calls = 0
  try {
    if (live) {
      const listing = JSON.parse(await fetchStudyBytes({url:studyModelRoot+"/models",method:"GET",timeoutMs:10000,maximumResponseBytes:1048576}))
      assert.ok(listing.data?.some(m => m.id === model), "designated local model absent")
      save(join(root,"model.json"),{model,listed:true,checkpoint:"NOT_ATTESTED"})
    }
    const episodes = []
    let initialState
    await Effect.runPromise(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      const state = (yield* runtime.snapshot).canonical
      initialState = contextHash(state)
      assert.equal(state.revision, 10)
      for (const [i, {caseId,mode}] of schedule.entries()) {
        const c = study.cases.find(c => c.id === caseId)
        const ref = references.get(caseId + "/" + mode)
        let hop = 0
        const result = yield* executeEvidenceTraversal(runtime, {entry:evidenceExampleKey("step:root"),
          question:c.question, mode:"AUDIT", auditEntryMode:mode, maximumHops:design.maximumHops,
          maximumEvidenceBytes:design.maximumEvidenceBytes,maximumWireBytes:design.maximumWireBytes,
          presentation:design.presentation, cell:{base_url:studyModelRoot,model,max_tokens:design.maximumOutputTokens}
        }, {
          target:key=>evidenceExampleTarget(key.atomUid,key.revisionId+1),
          features:(plan,step)=>Effect.succeed({encoderRevision:evidenceExampleConfig.encoderRevision,eventSha256:contextHash(plan.spec.event),
            values:[1,Math.min(c.question.length/4096,1),JSON.parse(plan.spec.event).hop/8,step.edges.length/8]}),
          admit:()=>Effect.die(new Error("AUDIT attempted to write a policy")),
          evaluate:()=>Effect.succeed({reward:null,observed:"terminal grade deferred",source:"PAIRED_READ_ONLY_AUDIT",continue:true}),
          http:{postJson:request=>Effect.tryPromise({try:async()=>{
            const wire = JSON.parse(Buffer.from(request.body))
            assert.equal(request.url, studyModelRoot + "/chat/completions"); assert.equal(wire.model, model)
            assert.equal(wire.max_tokens, design.maximumOutputTokens); assert.equal(wire.messages.length, 1)
            assert.equal(wire.messages[0].role, "user")
            if (hop === 0) assert.equal(digest(wire.messages[0].content), ref.promptSha256, "first prompt differs from the registered operator intervention")
            assert.ok(calls < design.maximumCalls && hop < design.maximumHops)
            if (live) checkAccess(root, registration)
            const prefix = join(root, "wire-" + (++calls))
            write(prefix + ".request", request.body)
            let raw
            if (live) {
              const tok = await fetchStudyBytes({url:"http://127.0.0.1:18801/tokenize",method:"POST",
                headers:{"Content-Type":"application/json"},body:JSON.stringify({model,messages:wire.messages}),timeoutMs:10000,maximumResponseBytes:1048576})
              write(prefix+".tokens", tok)
              const tokens = JSON.parse(tok)
              assert.ok(Number.isSafeInteger(tokens.count) && tokens.count > 0 && Number.isSafeInteger(tokens.max_model_len)
                && tokens.count + wire.max_tokens <= tokens.max_model_len, "complete prompt exceeds model budget")
              checkAccess(root, registration)
              raw = await fetchStudyBytes({...request, method:"POST", timeoutMs:30000})
            } else if (registration.kind === "replay") {
              const ep = original.episodes.find(e => e.case_id === caseId && e.arm === "trained" && e.mode === "AUDIT")
              assert.equal(hop, 0); assert.equal(digest(request.body), ep.hops[0].wire_request)
              raw = pinned(join(root, "store/objects", ep.hops[0].wire_response), ep.hops[0].wire_response)
            } else {
              const action = scriptedAction(study,c,hop)
              raw = Buffer.from(JSON.stringify({choices:[{message:{content:JSON.stringify({prediction:JSON.stringify(action),uncertainty:"scripted"})}}]}))
            }
            write(prefix+".response",raw); hop++
            return raw
          },catch:error=>new AdaptiveExecutorError({code:"HTTP_FAILED",detail:String(error)})})}
        })
        const after = contextHash((yield* runtime.snapshot).canonical)
        assert.equal(after, initialState)
        assert.equal(result.hops.length,hop)
        const path = join(root,"episode-"+i+".json")
        save(path,{caseId,entryMode:mode,stateBefore:initialState,stateAfter:after,traversalSha256:result.receiptContent.sha256})
        episodes.push(hashFile(path))
      }
    }).pipe(Effect.provide(layer(root)),Effect.provide(NodePosixFileSystemLive)))
    save(join(root,"finished.json"),{registrationSha256:hashFile(join(root,"registration.json")),initialState,calls,schedule,episodes})
    return verifyRuns(root,registration,design,schedule,study,criteria,references)
  } catch (error) {
    save(join(root,"failure.json"),{status:"INCOMPLETE",attempted:calls,received:readdirSync(root).filter(f=>f.endsWith(".response")).length,
      detail:String(error),at:new Date().toISOString()})
    throw error
  }
}
const [command, ...args] = process.argv.slice(2)
let output
if (command === "prepare" && (args.length === 3 || args.length === 4))
  output = prepare(args[0],resolve(args[1]),realpathSync(args[2]),args[3])
else if ((command === "run" || command === "check") && args.length === 1) {
  const root = realpathSync(args[0])
  if (command === "run") output = await run(root)
  else {
    const {registration,schedule,study,criteria} = open(root)
    if (!existsSync(join(root,"finished.json"))) {
      const names = readdirSync(root)
      output = { kind:registration.kind, status:"INCOMPLETE", decision:"RECHECK",
        attempted:names.filter(n=>n.endsWith(".request")).length, received:names.filter(n=>n.endsWith(".response")).length }
      process.exitCode = 1
    } else output = verifyRuns(root,registration,design,schedule,study,criteria,references)
  }
} else throw Error("usage: entry-action.mjs prepare scripted|replay|live NEW_PRIVATE_ROOT ARCHIVE [LIVE_APPROVAL_REF] | run ROOT | check ROOT")
console.log(JSON.stringify(output,null,2))
