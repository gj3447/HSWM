/** Source-blind entry selection, actual local retrieval, external training grade and owner-admitted native W. */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { createInterface } from "node:readline"
import { Effect } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js"
import { canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js"
import { NodePosixFileSystemLive } from "../../src/hswm/effect-runtime/dist/effect-posix-filesystem.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/dist/semantic-context-runtime.js"
import { readActivationPolicy, prepareActivationInitialization } from "../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js"
import { executeActivationLoop } from "../../src/hswm/effect-runtime/dist/semantic-context-loop-runtime.js"
import { withLocalActivationSession } from "../../src/hswm/effect-runtime/dist/semantic-context-read-session.js"
import { contextHash } from "../../src/hswm/effect-runtime/dist/semantic-context-domain.js"

const [phase,branch,dir,rawBlind,goldPath]=process.argv.slice(2)
const train=phase==="train", store=resolve(dir), blind=resolve(rawBlind)
assert.ok(["init","train","audit"].includes(phase) && ["initial","first-credit","terminal-credit"].includes(branch))
assert.equal(Boolean(goldPath),train);assert.ok(!train || branch!=="initial")
const sha=b=>createHash("sha256").update(b).digest("hex"), bytes=x=>Buffer.from(JSON.stringify(x)), take=x=>{if(x._tag==="Left")throw x.left;return x.right}
function pinned(file,hash){const b=readFileSync(file);assert.equal(sha(b),hash);return JSON.parse(b)}
const lock=JSON.parse(readFileSync(join(import.meta.dirname,"cohort.json")))
const program=pinned(join(import.meta.dirname,"protocol.jsonld"),lock.protocolSha256)
const cases=pinned(join(blind,"cases.json"),lock.blindManifestSha256)
const labels=train?pinned(goldPath,lock.goldSha256.train):null
const credit=train ? program.feedback[branch==="first-credit"?"first":"terminal"] : null
assert.deepEqual(program.policyArms,["rank","named"])
assert.deepEqual(program.feedback,{first:"FIRST_OPENED_DOCUMENT_IN_REQUIRED_SET",terminal:"ALL_REQUIRED_SENTENCES_RETURNED"})
const schemaVersion="question-entry-policy-v1",owner="owner:question-entry",scope="isolated-question-entry",authorizationRef="entry-map-study"
const schema={_tag:"HSWMCanonicalSchemaV2",contractVersion:"hswm-canonical-schema-contract/v2",schemaVersion,scientificStatus:"UNJUDGED",
  bootstrapTrustStatement:"Isolated first-document policy. The registered criterion grades the executed retrieval.",owners:[{address:owner,obligation:"Admit only grade-bound local policy transitions."}],
  kinds:[
    {kind:"semantic_participant",form:"ENTITY",revisionPolicy:"SINGLETON",allowedOwners:[owner],minimumArity:0,referenceContracts:[]},
    {kind:"semantic_relation",form:"RELATION",revisionPolicy:"SINGLETON",allowedOwners:[owner],minimumArity:3,referenceContracts:[
      {referenceType:"hswm:semantic:role",roles:["subject","context","evidence"].map(role=>({role,minimum:1,maximum:1,targetKinds:["semantic_participant"]}))}]},
    {kind:"semantic_context_policy",form:"RELATION",revisionPolicy:"LINEAR",allowedOwners:[owner],minimumArity:1,referenceContracts:[
      {referenceType:"hswm:context-policy:scope",roles:[{role:"candidate-root",minimum:1,maximum:2,targetKinds:["semantic_relation"]}]},
      {referenceType:"hswm:reference:supersedes",roles:[{role:"hswm:role:predecessor",minimum:0,maximum:1,targetKinds:["semantic_context_policy"]}]}]}]}
const schemaBytes=take(canonicalAtomV2SchemaContentBytes(schema))
const key=(atomUid,revisionId=0)=>({schemaVersion,lineageId:"entry",atomUid,revisionId})
const target=rev=>({key:key("policy:entry",rev),owner,scope,authorizationRef,decidedAt:"2026-12-10T00:00:00.000Z"})
const config={encoderRevision:"entry-mention/v1",featureNames:program.features,alpha:program.alpha}
const spec=event=>({contract:"hswm-semantic-context-spec/v1",event,mandatoryRelationUids:[],maximumContextBytes:65536,
  candidates:program.policyArms.map(id=>({id,summary:"Select the first document using "+id,relationUids:["entry:"+id]})),minimumConfidence:0,minimumMargin:0})

function seed(rt){return Effect.gen(function*(){
  assert.equal((yield* rt.snapshot).canonical.revision,0)
  const writes=[]
  function add(uid,kind,payload,mediaType="application/json",references=[]){return Effect.gen(function*(){
    const content=yield* rt.stageContent(mediaType,bytes(payload))
    writes.push({_tag:"CanonicalAtomV2",contractVersion:"hswm-canonical-atom/v2",key:key(uid),kind,responsibilityOwner:owner,content,references,
      lifecycle:"ADMITTED",provenance:{mode:"BOOTSTRAP",sourceRef:null,evidenceSha256:lock.protocolSha256}})
  })}
  yield* add("task","semantic_participant",{criteriaOwner:program.criteriaOwner,feedback:program.feedback})
  yield* add("context","semantic_participant",{dataset:program.datasetSha256,protocol:lock.protocolSha256,observer:program.observationRole,downstream:"body-cue"})
  for(const arm of program.policyArms){
    yield* add("source:"+arm,"semantic_participant",{arm,program:program["@id"]})
    const refs=["task","context","source:"+arm].map((id,i)=>({referenceType:"hswm:semantic:role",role:["subject","context","evidence"][i],target:key(id)}))
    yield* add("entry:"+arm,"semantic_relation",{semanticText:"Read the selected first source and follow a bound mention for the second.",disposition:"delegate",
      uncertainty:"grade only after actual source reads",exceptionRefs:[],trace:null,outcome:null},"application/vnd.hswm.llm-semantic-relation-v1+json",refs)
  }
  const env=yield* Effect.forEach(writes,a=>describeCanonicalAtomV2Envelope(a).pipe(Effect.map(envelope=>({key:a.key,payload:a.content,envelope}))))
  yield* rt.submit(makeCanonicalAtomV2ContentBoundInput(sha(schemaBytes),{_tag:"CommitCanonicalAtomsV2",contractVersion:"hswm-canonical-transition/v2",
    transitionId:"entry-initialize",expectedStateRevision:0,schemaVersion,actorClaim:owner,authorizationRef,scope,decidedAt:target(0).decidedAt,
    traceRef:null,readSet:[],writes,provenanceSha256:lock.protocolSha256},env))
  const plan=yield* prepareSemanticContext(rt,spec("initialize"))
  const proposal=yield* prepareActivationInitialization(rt,plan,config,target(0))
  yield* rt.submit(proposal.candidate)
})}

function reader(){
  const child=spawn("python3",["-B",join(import.meta.dirname,"entry_reader.py"),"serve",blind],{stdio:["pipe","pipe","inherit"]})
  const ended=new Promise((resolve,reject)=>{child.once("error",reject);child.once("close",resolve)})
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  return {call:async cmd=>{
    await new Promise((res,rej)=>child.stdin.write(JSON.stringify(cmd)+"\n",err=>err?rej(err):res()))
    const next=await lines.next();assert.ok(!next.done,"reader closed before producing an observation")
    return JSON.parse(next.value)
  },close:async()=>{child.stdin.end();await lines.return?.();assert.equal(await ended,0)}}
}
function evaluate(rt,tool){return Effect.gen(function*(){
  const head=()=>Effect.gen(function*(){
    const snap=yield* rt.snapshot
    const latest=snap.canonical.atoms.filter(a=>a.key.atomUid==="policy:entry").sort((a,b)=>b.key.revisionId-a.key.revisionId)[0]
    const read=yield* readActivationPolicy(rt,yield* prepareSemanticContext(rt,spec("read-head")),latest.key)
    return {revision:latest.key.revisionId,policySha256:latest.content.sha256,scopeSha256:read.policy.scopeSha256,head:contextHash(snap.journalHead)}
  })
  const start=yield* head();let revision=start.revision
  const rows=[]
  for(const c of cases.filter(c=>(c.split==="train")===train)){
    const features=yield* Effect.promise(()=>tool.call({op:"features",caseId:c.id}))
    assert.equal(features.mapSha256,c.maps.lead);assert.equal(features.questionSha256,sha(c.question))
    if(train && !features.opportunity)continue
    const event=JSON.stringify({caseId:c.id,questionSha256:features.questionSha256,mapSha256:c.maps.lead,baseline:features.baseline,
      named:features.actions.named.first,opportunity:features.opportunity,values:features.values})
    const plan=yield* prepareSemanticContext(rt,spec(event))
    let lookup,action,observation=null,reward=null
    const result=yield* executeActivationLoop(rt,plan,{mode:train?"TRAIN":"AUDIT",decision:{policyKey:key("policy:entry",revision),
      mode:train?"EXPLORE":"EXPLOIT",features:{encoderRevision:config.encoderRevision,eventSha256:contextHash(event),values:features.values}},
      target:target(revision+1),presentation:"execution_tail",cell:{base_url:"https://fixture.invalid/v1",model:"LOCAL_BOUND_SOURCE_READER",max_tokens:512}},{
      http:{postJson:request=>Effect.promise(async()=>{
        assert.equal(lookup,undefined)
        const frame=JSON.parse(JSON.parse(Buffer.from(request.body)).messages[0].content.split("\n")[1])
        assert.equal(frame.event,event);assert.equal(frame.frames.length,1)
        action=JSON.parse(frame.frames[0].roles.find(r=>r.role==="evidence").contentUtf8).arm
        assert.ok(program.policyArms.includes(action));assert.equal(frame.frames[0].relation.key.atomUid,"entry:"+action)
        lookup=await tool.call({op:"read",caseId:c.id,action,featureBytes:features.featureBytes})
        assert.equal(lookup.caseId,c.id);assert.equal(lookup.first,features.actions[action].first)
        return bytes({choices:[{message:{content:JSON.stringify({prediction:JSON.stringify(lookup.references),uncertainty:"local-read:"+contextHash(lookup)})}}]})
      })},
      evaluate:ex=>Effect.gen(function*(){
        assert.equal(ex.selection.candidateId,action);assert.deepEqual(JSON.parse(ex.trace.prediction),lookup.references)
        if(train){
          const facts=labels[c.id],refs=new Set(lookup.references.map(r=>JSON.stringify([r.doc,r.sentence])))
          const firstScore=Number(lookup.opened.length>0 && facts.some(([doc])=>doc===lookup.opened[0]))
          const terminalScore=Number(facts.length>0 && facts.every(x=>refs.has(JSON.stringify(x))))
          reward=credit===program.feedback.first?firstScore:terminalScore
          observation=yield* rt.stageContent("application/json",bytes({caseId:c.id,arm:action,trace:ex.trace.traceContent.sha256,criterion:credit,
            firstScore,terminalScore,reward,labelsSha256:lock.goldSha256.train,returnSha256:contextHash(lookup.references)}))
        }
        return {reward,observed:observation?.sha256??"audit-blind",source:credit??"AUDIT_NO_FEEDBACK",continue:true}
      }),admit:p=>rt.submit(p.candidate)
    })
    const sel=result.execution.selection,trace=result.execution.trace
    assert.ok(trace && sel.policyKey.revisionId===revision)
    const row={caseId:c.id,split:c.split,revision,policySha256:sel.policyContent.sha256,action,values:features.values,
      scores:sel.scores.map(s=>({candidate:s.candidateId,mean:s.mean,score:s.score})),traceSha256:trace.traceContent.sha256,
      wireSha256:trace.transport.request.sha256,lookup}
    if(train){
      const feedback=result.proposal.outcomeContent
      assert.equal(result.readback.atom.key.revisionId,++revision)
      assert.equal(result.readback.policy.feedbackSha256,feedback.sha256)
      Object.assign(row,{reward,criterion:credit,observationSha256:observation.sha256,feedbackSha256:feedback.sha256,successorSha256:result.readback.atom.content.sha256})
    }else assert.ok(result.proposal===null && result.readback===null)
    rows.push(row)
  }
  assert.equal(rows.length,train?program.trainOpportunities:program.perDomain*program.domains.length)
  const end=yield* head();if(!train)assert.deepEqual(end,start)
  return {phase,branch,pid:process.pid,parent:process.ppid,start,end,rows}
})}
const tool=phase==="init"?null:reader()
try {
  const result=await Effect.runPromise(Effect.gen(function*(){
    const base=yield* CanonicalAtomV2DurableRuntime
    if(phase==="init"){yield* seed(base);return {initialized:true}}
    const session=yield* withLocalActivationSession(store,base,rt=>evaluate(rt,tool))
    return {...session.result,sessionReads:session.reads}
  }).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(store,"entry-map",schemaBytes,phase==="audit"?[]:[
    {authorizationRef,schemaVersion,schemaContentSha256:sha(schemaBytes),scopes:[scope]}])),Effect.provide(NodePosixFileSystemLive)))
  console.log(JSON.stringify(result))
} finally { if(tool)await tool.close() }
