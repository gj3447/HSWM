/** Controlled feedback on one already executed, source-grounded but semantically incomplete answer. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js"
import { canonicalAtomV2SchemaContentBytes, decodeCanonicalAtomV2SchemaContent } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js"
import { evidenceExampleSchema, evidenceExampleKey, evidenceExampleTarget, evidenceExampleConfig, seedEvidenceExample } from "../../src/hswm/effect-runtime/dist/semantic-context-evidence-example.js"
import { executeEvidenceTraversal, readEvidenceStep } from "../../src/hswm/effect-runtime/dist/semantic-context-evidence-runtime.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/dist/semantic-context-runtime.js"
import { prepareActivationLearning, selectContextActivation } from "../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js"
import { contextHash } from "../../src/hswm/effect-runtime/dist/semantic-context-domain.js"
import { updateActivation } from "../../src/hswm/effect-runtime/dist/semantic-context-activation-domain.js"
import { NodePosixFileSystemLive } from "../../src/hswm/effect-runtime/dist/effect-posix-filesystem.js"
import { cases, definitions } from "./evidence-corpus.mjs"
import { compileTerminalCriteria } from "./terminal-evidence.mjs"
import { literalFeedback, sourceIdFeedback, studyFeedback, verifyHopFeedback } from "./evidence-feedback.mjs"

const take = value => { if (value._tag === "Left") throw value.left; return value.right }
const sha = data => createHash("sha256").update(data).digest("hex")
const bytes = take(canonicalAtomV2SchemaContentBytes(evidenceExampleSchema))
const schemaSha = take(decodeCanonicalAtomV2SchemaContent(bytes)).binding.content.sha256
const item = cases.find(c => c.id === "train-luma-cargo")
const nodes = definitions.map(n => {
  const edges = n.next.map((next,i)=>({id:i===0?"left":"right",link:n.id+"_"+next,resource:next,enteredRole:"from",exitedRole:"to",next}))
  return {...n, edges, navigation:{schema:"usl-agent-context/v1",namespace:"feedback-fixture",planDigest:"sha256:"+contextHash(definitions),focus:n.id,
    meanings:[{name:"next",description:"Declared fixture link",roles:["from","to","scope"].map(name=>({name,kind:"any"}))}],
    links:edges.map(e=>({name:e.link,meaning:"next",participants:[{role:"from",resource:n.id},{role:"to",resource:e.next},{role:"scope",resource:"boundary"}]})),
    paths:edges.map(e=>({resource:e.resource,steps:[{link:e.link,meaning:"next",from:n.id,to:e.next,enteredRole:"from",exitedRole:"to"}]})),
    resources:[],routes:null,target:null,coverage:{complete:true},interpretation:{traversal:"ROLE_INCIDENCE",declarationStatus:"DECLARED",
      semanticTruth:"NOT_EVALUATED",reachability:"NOT_OBSERVED",execution:"NOT_PLANNED"}}}
})
const criterionBytes = readFileSync(new URL("./terminal-criteria.v1.jsonld",import.meta.url))
const criterionSha = sha(criterionBytes), rule = compileTerminalCriteria(JSON.parse(criterionBytes), cases, nodes).get(item.id)
const arms = ["observation","source-ids","literal"]
const j = p => JSON.parse(readFileSync(p))
const save = (p,x) => writeFileSync(p,JSON.stringify(x,null,2)+"\n",{flag:"wx",mode:0o600})
const [mode,path,arm] = process.argv.slice(2)
assert.ok(path && ["run","check","admit","read"].includes(mode),"usage: feedback-admission.mjs run NEW_RUN | check RUN")
const root = resolve(path)
const key = evidenceExampleKey("policy:sola")
const withStore = (partition,f) => Effect.runPromise(Effect.gen(function*(){return yield* f(yield* CanonicalAtomV2DurableRuntime)}).pipe(
  Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(join(root,partition),"feedback-fixture",bytes,[{
    authorizationRef:"traversal-example",schemaVersion:evidenceExampleSchema.schemaVersion,schemaContentSha256:schemaSha,scopes:["isolated-example"]}])),
  Effect.provide(NodePosixFileSystemLive)))
const read = (rt,ref) => rt.readContent(ref).pipe(Effect.map(b=>{assert.equal(sha(b),ref.sha256);return JSON.parse(Buffer.from(b))}))
const features = (plan, step) => Effect.succeed({encoderRevision:evidenceExampleConfig.encoderRevision,eventSha256:contextHash(plan.spec.event),
  values:[1,item.question.length/4096,JSON.parse(plan.spec.event).hop/8,step.edges.length/8]})
function implementation() {
  const paths = ["_research/multihop_activation_v1/evidence-feedback.mjs","_research/multihop_activation_v1/terminal-evidence.mjs",
    "src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js","src/hswm/effect-runtime/dist/semantic-context-activation-domain.js",
    "src/hswm/effect-runtime/dist/semantic-context-evidence-runtime.js","src/hswm/effect-runtime/dist/semantic-context-neural-domain.js"]
  return Object.fromEntries(paths.map(path=>[path,sha(readFileSync(resolve(import.meta.dirname,"../..",path)))]))
}
function exercise(rt, qualified) {
  return Effect.gen(function*(){
    yield* seedEvidenceExample(rt,nodes)
    const before = (yield* rt.snapshot).canonical.revision
    let i=0
    const run = yield* executeEvidenceTraversal(rt,{entry:evidenceExampleKey("step:root"),question:item.question,mode:"TRAIN",
      maximumHops:3,maximumWireBytes:393216,maximumEvidenceBytes:8192,cell:{base_url:"https://fixture.invalid/v1",model:"SCRIPTED_LOCAL",max_tokens:512}},{
      http:{postJson:()=>Effect.sync(()=>{
        const action = i++ < 2 ? {action:"FOLLOW",edgeId:"left"} : {action:"ANSWER",answer:"cyan",
          citations:[{sourceId:"root",quote:"Luma"},{sourceId:"iven",quote:"port"},{sourceId:"sola",quote:"marker"}]}
        return Buffer.from(JSON.stringify({choices:[{message:{content:JSON.stringify({prediction:JSON.stringify(action),uncertainty:"scripted"})}}]}))
      })}, features,target:k=>evidenceExampleTarget(k.atomUid,k.revisionId+1),
      evaluate:execution=>Effect.sync(()=>qualified ? studyFeedback(literalFeedback,rule,criterionSha,item,nodes,execution) :
        {reward:null,observed:"retain the single trace before feedback intervention",source:"SCRIPTED_ENGINEERING_CONTROL",continue:true}),
      admit:proposal=>qualified ? rt.submit(proposal.candidate) : Effect.die(new Error("capture must preserve the parent policy"))
    })
    assert.equal(i,3);assert.equal(run.status,"ANSWERED");assert.equal(run.answer,item.answer)
    assert.deepEqual(run.visited.map(v=>v.sourceId),item.route)
    const after=(yield* rt.snapshot).canonical.revision
    assert.equal(after,before+(qualified?3:0))
    for(const [index,h] of run.hops.entries()){
      assert.equal(h.rejection,null)
      if(!qualified) {assert.equal(h.result.proposal,null);continue}
      const e=h.result, selected=e.execution.selection, trace=e.execution.trace.traceContent
      const actionOutcome=yield* read(rt,JSON.parse(e.assessment.observed).outcome)
      const learned=yield* read(rt,e.proposal.outcomeContent)
      const expected=studyFeedback(literalFeedback,rule,criterionSha,item,nodes,e.execution,run.visited.slice(0,index+1))
      verifyHopFeedback(expected,e.assessment,actionOutcome,learned,trace,selected)
      assert.equal(expected.reward,index===2?0:1)
      assert.equal(e.readback.atom.key.revisionId,selected.policyKey.revisionId+1)
      assert.equal(e.readback.atom.content.sha256,contextHash(e.proposal.policy))
    }
    return run.receiptContent
  })
}
async function generate() {
  mkdirSync(root,{mode:0o700})
  const receipt = await withStore("observation",rt=>exercise(rt,false))
  save(join(root,"receipt.json"),receipt)
  save(join(root,"implementation.json"),implementation())
  for(const name of arms.slice(1)){
    execFileSync("cp",["-a","--",join(root,"observation"),join(root,name)])
    child("admit",name)
  }
  const normal=await withStore("qualified-train",rt=>exercise(rt,true))
  save(join(root,"qualified-train.json"),normal)
}
function child(operation,name){
  const envelope=JSON.parse(execFileSync(process.execPath,[fileURLToPath(import.meta.url),operation,root,name],{timeout:60000,maxBuffer:1048576}))
  assert.ok(envelope.parent===process.pid && envelope.pid!==process.pid)
  return envelope.value
}
async function worker() {
  assert.ok(arms.includes(arm) && (mode!=="admit" || arm!=="observation"))
  return withStore(arm,rt=>Effect.gen(function*(){
    const receipt = yield* read(rt,j(join(root,"receipt.json"))), hop=receipt.hops.at(-1)
    const trace=yield* read(rt,hop.trace), request=yield* read(rt,trace.requestContent), selection=request.assembly.selection
    const response=yield* read(rt,trace.responseContent), wire=yield* read(rt,trace.transport.request)
    assert.equal(wire.messages[0].content,request.prompt); assert.equal(response.prediction,trace.prediction)
    assert.deepEqual(selection.policyKey,key);assert.equal(selection.mode,"EXPLORE")
    const {step}=yield* readEvidenceStep(rt,hop.stepKey)
    const plan=yield* prepareSemanticContext(rt,{...step.spec,event:request.assembly.payload.event})
    const profile=arm==="literal"?literalFeedback:sourceIdFeedback
    const assessment=studyFeedback(profile,rule,criterionSha,item,nodes,
      {selection,assembly:request.assembly,trace},receipt.visited)
    assert.equal(assessment.reward, arm==="literal"?0:1)
    const target=evidenceExampleTarget(key.atomUid,1)
    if(mode==="admit"){
      assert.equal(plan.planSha256,trace.planSha256)
      const proposal=yield* prepareActivationLearning(rt,plan,
        {traceContent:hop.trace,reward:assessment.reward,observed:assessment.observed,source:assessment.source},target)
      yield* rt.submit(proposal.candidate)
      const readback=(yield* rt.snapshot).canonical.atoms.find(a=>a.key.atomUid===key.atomUid && a.key.revisionId===1)
      assert.equal(readback.content.sha256,contextHash(proposal.policy))
      save(join(root,arm+".json"),{policySha256:readback.content.sha256,outcome:proposal.outcomeContent})
      return {revision:readback.key.revisionId}
    }
    const state=(yield* rt.snapshot).canonical
    const revision=arm==="observation"?0:1
    const policyKey=evidenceExampleKey(key.atomUid,revision)
    const prior=yield* read(rt,selection.policyContent)
    let outcomeSha256=null
    if(arm!=="observation"){
      const receipt=j(join(root,arm+".json")),outcome=yield* read(rt,receipt.outcome)
      outcomeSha256=receipt.outcome.sha256
      assert.equal(outcome.traceContent.sha256,hop.trace.sha256)
      assert.equal(outcome.reward,assessment.reward);assert.equal(outcome.observed,assessment.observed)
      assert.equal(outcome.source,assessment.source);assert.equal(outcome.selectionSha256,contextHash(selection))
      assert.equal(contextHash(take(updateActivation(prior,selection.candidateId,selection.features,outcome.reward,outcomeSha256))),receipt.policySha256)
    }
    const chosen=yield* selectContextActivation(rt,plan,{policyKey,features:selection.features,mode:"EXPLOIT"})
    assert.equal(chosen.policyContent.sha256,arm==="observation"?selection.policyContent.sha256:j(join(root,arm+".json")).policySha256)
    return {arm,revision,stateRevision:state.revision,executed:selection.candidateId,reward:arm==="observation"?null:assessment.reward,
      criterion:arm==="literal"?JSON.parse(assessment.observed).reason:null,outcomeSha256,traceSha256:hop.trace.sha256,
      requestSha256:trace.transport.request.sha256,responseSha256:trace.transport.response.sha256,parentSha256:selection.policyContent.sha256,
      policySha256:chosen.policyContent.sha256,nextChoice:chosen.candidateId,scores:chosen.scores}
  }))
}
if(mode==="admit" || mode==="read") console.log(JSON.stringify({value:await worker(),pid:process.pid,parent:process.ppid}))
else {
  if(mode==="run") await generate()
  assert.deepEqual(implementation(),j(join(root,"implementation.json")),"compiled or criterion implementation changed")
  const rows=arms.map(name=>child("read",name))
  for(const field of ["executed","traceSha256","requestSha256","responseSha256","parentSha256"])
    assert.equal(new Set(rows.map(r=>r[field])).size,1)
  assert.equal(new Set(rows.map(r=>r.policySha256)).size,3)
  const ns="urn:hswm:evidence-feedback:v1:", runId=ns+rows[0].traceSha256
  const ref=hash=>({"@id":"urn:sha256:"+hash})
  const directTraining=await withStore("qualified-train",rt=>Effect.gen(function*(){
    const receipt=yield* read(rt,j(join(root,"qualified-train.json")))
    const state=(yield* rt.snapshot).canonical, steps=[]
    for (const [i,h] of receipt.hops.entries()){
      const actionOutcome=yield* read(rt,JSON.parse(h.assessment.observed).outcome)
      const child=state.atoms.find(a=>a.key.atomUid===h.policyAfter.atomUid && a.key.revisionId===h.policyAfter.revisionId)
      const policy=yield* read(rt,child.content)
      const outcome=JSON.parse(readFileSync(join(root,"qualified-train/objects",policy.feedbackSha256)))
      assert.equal(contextHash(outcome),policy.feedbackSha256)
      assert.equal(outcome.traceContent.sha256,h.trace.sha256);assert.equal(outcome.reward,h.assessment.reward)
      assert.equal(outcome.observed,h.assessment.observed)
      assert.equal(outcome.reward,i===2?0:1)
      const observed=JSON.parse(actionOutcome.external.observed)
      assert.equal(observed.criterionSha256,criterionSha)
      steps.push({ordinal:i+1,step:h.stepKey.atomUid,reward:outcome.reward,reason:observed.reason,policySha256:child.content.sha256,
        traceSha256:h.trace.sha256,outcomeSha256:policy.feedbackSha256})
    }
    assert.equal(steps.length,3)
    return steps
  }))
  const entries=rows.map(r=>({
    "@id":runId+"-"+r.arm, "@type":"FeedbackArm", ...r, "prov:used":ref(r.traceSha256),
    ...(r.outcomeSha256 ? {feedback:{"@id":"urn:sha256:"+r.outcomeSha256,"@type":"GradedOutcome",
      "prov:wasDerivedFrom":ref(r.traceSha256),reward:r.reward},
      admitted:{...ref(r.policySha256),"@type":"AdmittedPolicy","prov:wasDerivedFrom":[ref(r.parentSha256),ref(r.outcomeSha256)]}} : {}),
    nextRead:{"@id":runId+"-read-"+r.arm,"@type":"prov:Activity","prov:used":ref(r.policySha256),
      revision:r.revision,candidate:r.nextChoice}
  }))
  console.log(JSON.stringify({"@context":{"@vocab":ns,prov:"http://www.w3.org/ns/prov#"},
    "@id":runId,"@type":"prov:Activity","prov:used":[ref(criterionSha),ref(rows[0].traceSha256)],
    owner:{"@id":"bhgman:trinity:son"},role:"SCRIPTED_COMMON_TRACE_NATIVE_ADMISSION_AND_REOPEN",
    caseId:item.id,criterionSha256:criterionSha,implementation:Object.entries(implementation()).map(([path,sha256])=>({path,sha256})),
    modelCalls:0,sharedPolicyWrites:0,normalTraining:directTraining,rows:entries},null,2))
}
