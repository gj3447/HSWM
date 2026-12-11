/** Deterministic offline exposure experiment using the native matched execution and owner ports. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, writeFileSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { contextHash } from "../../src/hswm/effect-runtime/dist/semantic-context-domain.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/dist/semantic-context-runtime.js"
import { executeMatchedActivations, prepareMatchedActivationLearning, selectContextActivation } from "../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js"
import { decision, initialize, inStore, lineage, policyKey, schema, spec, target } from "./fixture.mjs"

const [phase, directory] = process.argv.slice(2)
if (!directory || !["run", "weaken", "retest", "readback"].includes(phase)) throw Error("node review-study.mjs run NEW_DIRECTORY")
const out = resolve(directory), root = join(out, "store"), file = fileURLToPath(import.meta.url)
const cli = fileURLToPath(new URL("../../src/hswm/effect-runtime/bin/hswm-activation", import.meta.url))
const cell = {base_url:"https://fixture.invalid/v1",model:"LOCAL_OPTIONAL_FIELD_READER",max_tokens:128}
const evaluator = "fixture:independent-binary-answer/v1"
const bytes = value => Buffer.from(JSON.stringify(value))
const save = (name, value) => writeFileSync(join(out, name), JSON.stringify(value) + "\n", { flag:"wx", mode:0o600 })
const load = name => JSON.parse(readFileSync(join(out, name), "utf8"))
const reviewSpec = event => ({ ...spec(event), candidates: [
  {id:"include",summary:"Use current and optional legacy field",relationUids:["rule:current","rule:legacy"]},
  {id:"exclude",summary:"Use current field",relationUids:["rule:current"]}] })
const event = (epoch, i, gold, on, off, contextId = "modern") => JSON.stringify({ contextId, epoch, case:i,
  record:{ legacy: String(on ? gold : 1-gold), current: String(off ? gold : 1-gold) } })
const transport = {postJson:wire=>Effect.sync(()=>{
  const payload = JSON.parse(JSON.parse(Buffer.from(wire.body)).messages[0].content.split("\n")[1])
  const fields = payload.frames.map(frame=>JSON.parse(frame.roles.find(r=>r.role==="evidence").contentUtf8).readField)
  assert.ok(fields.join(",")==="current" || fields.join(",")==="current,legacy")
  // Adding the legacy override changes the executed field reader. No access to the expected answer.
  const prediction = JSON.parse(payload.event).record[fields.at(-1)]
  return bytes({choices:[{message:{content:JSON.stringify({prediction,uncertainty:"deterministic"})}}]})
})}
function pair(rt, rev, input, answer) { return Effect.gen(function* () {
  const plan = yield* prepareSemanticContext(rt,reviewSpec(input))
  const run = yield* executeMatchedActivations(rt,plan,decision(input,rev,"EXPLORE"),"complement",cell,transport)
  const observation = yield* rt.stageContent("application/vnd.hswm.matched-binary-observation-v1+json",bytes({
    contract:"hswm-matched-binary-observation/v1",planSha256:plan.planSha256,eventSha256:contextHash(input),output:String(answer),evaluator
  }))
  return { mode:"complement", first:run.first.trace.traceContent, second:run.second.trace.traceContent, observation }
})}
function admit(rt, rev, input, gold, existing) { return Effect.gen(function* () {
  const receipt = existing ?? (yield* pair(rt,rev,input,gold))
  const plan = yield* prepareSemanticContext(rt,reviewSpec(input))
  const proposal = yield* prepareMatchedActivationLearning(rt,plan,receipt,target(rev+1))
  yield* rt.submit(proposal.candidate)
})}
function select(rt, rev, context) { return Effect.gen(function* () {
  const input = event("holdout",0,1,true,true,context)
  const plan = yield* prepareSemanticContext(rt,reviewSpec(input))
  return yield* selectContextActivation(rt,plan,decision(input,rev))
})}
const jsonCli = request => JSON.parse(execFileSync(cli, [], { input:bytes(request), encoding:"utf8", stdio:["pipe","pipe","pipe"], maxBuffer:8*1024*1024 }))
function collect(rt, rev, retest) { return Effect.gen(function* () {
  const cases = Array.from({length:16}, (_,i)=>{
    const gold = i%2, usual = i>=3
    const on = i===0 || (retest ? usual : i===2), off = i===0 || (retest ? i===2 : usual)
    return {event:event(retest?"restored":"changed",i,gold,on,off),group:"fixture-family-"+i,protected:i===0}
  })
  const protocol = { policyKey:policyKey(rev), priorPolicyKey:retest?policyKey(1):null, ruleUid:"rule:legacy",
    contextId:"modern", backendSha256:contextHash(cell), evaluator, minimumEffect:0.05, cases }
  const plan = yield* prepareSemanticContext(rt,reviewSpec(cases[0].event))
  const base = {contract:"hswm-context-activation-cli/v1",action:"rule-review-graph",durableRoot:root,
    journalLineageId:lineage,schema,spec:plan.spec,expectedPlanSha256:plan.planSha256}
  const ask = (protocol, receipts) => jsonCli({...base,review:{protocol,receipts}})
  const initial = ask(protocol,[])
  const graphNode = (g,kind) => g["@graph"].find(n=>n["@type"]===kind)
  const protocolId = graphNode(initial,"RuleReviewProtocol")["@id"]
  assert.equal(graphNode(initial,"RuleReview").missingPairs,16)
  const receipts=[]
  for (const [i,c] of cases.entries()) receipts.push(yield* pair(rt,rev,c.event,i%2))
  const result = ask(protocol,receipts)
  assert.equal(graphNode(result,"RuleReviewProtocol")["@id"],protocolId)
  const review = graphNode(result,"RuleReview")
  assert.equal(review.decision,retest?"REACTIVATE_CANDIDATE":"WEAKEN_CANDIDATE")
  assert.equal(review.delta,retest?0.75:-0.75)
  const prefix = retest?"retest":"weaken"
  save(prefix+".jsonld",result)
  if (!retest) {
    const missing=ask(protocol,receipts.slice(1))
    assert.equal(graphNode(missing,"RuleReview").reason,"MISSING_PAIR")
    save("incomplete.jsonld",missing)
    const guarded=ask({...protocol,cases:cases.map((c,i)=>({...c,protected:i===1}))},receipts)
    assert.equal(graphNode(guarded,"RuleReview").reason,"PROTECTED_EXCLUSION_FAILED")
    save("protected.jsonld",guarded)
    const grouped=ask({...protocol,cases:cases.map(c=>({...c,group:"single-episode"}))},receipts)
    assert.equal(graphNode(grouped,"RuleReview").decision,"HOLD")
    save("grouped.jsonld",grouped)
    const unequal = graphNode(ask({...protocol,cases:cases.map((c,i)=>({...c,group:i<3?"exceptions":"common"}))},receipts),"RuleReview")
    assert.equal(unequal.pairMean,-0.75)
    assert.ok(Math.abs(unequal.delta + 1/3) < 1e-12)
    assert.throws(()=>ask(protocol,[receipts[0],receipts[0]]))
    assert.throws(()=>ask({...protocol,backendSha256:"0".repeat(64)},[receipts[0]]))
  }
  assert.equal((yield* select(rt,rev,"modern")).policyKey.revisionId, rev)
  // Apply only actual binary arm rewards through the existing owner. The graph is not the writer.
  yield* admit(rt,rev,cases[3].event,1,receipts[3])
  yield* admit(rt,rev+1,event(prefix+"-confirmation",100,0,retest,!retest),0)
  return { protocolId, decision:review.decision, delta:review.delta }
})}
if (phase==="run") {
  mkdirSync(out,{mode:0o700})
  mkdirSync(root,{mode:0o700})
  for (const step of ["weaken","retest","readback"]) execFileSync(process.execPath,[file,step,out],{stdio:"inherit"})
} else if (phase==="weaken") {
  console.log(await inStore(root,true,rt=>Effect.gen(function* () {
    const first=event("warmup",0,1,true,false)
    yield* initialize(rt,reviewSpec(first))
    yield* admit(rt,0,first,1)
    save("archive-scores.json",(yield* select(rt,1,"archive")).scores)
    assert.equal((yield* select(rt,1,"modern")).candidateId,"include")
    return yield* collect(rt,1,false)
  })))
} else if (phase==="retest") {
  console.log(await inStore(root,true,rt=>Effect.gen(function* () {
    assert.equal((yield* select(rt,3,"modern")).candidateId,"exclude")
    assert.deepEqual((yield* select(rt,3,"archive")).scores,load("archive-scores.json"))
    return yield* collect(rt,3,true)
  })))
} else {
  console.log(await inStore(root,false,rt=>Effect.gen(function* () {
    const selection=yield* select(rt,5,"modern")
    assert.equal(selection.candidateId,"include")
    assert.deepEqual((yield* select(rt,5,"archive")).scores,load("archive-scores.json"))
    return { reopenedRevision:selection.policyKey.revisionId, selected:selection.candidateId }
  })))
}
