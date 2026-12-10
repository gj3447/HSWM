/** One isolated native map-selection policy. The local retrieval tool receives a blind case and one route. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { Effect } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js"
import { canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js"
import { NodePosixFileSystemLive } from "../../src/hswm/effect-runtime/dist/effect-posix-filesystem.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/dist/semantic-context-runtime.js"
import { readActivationPolicy, prepareActivationInitialization } from "../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js"
import { executeActivationLoop } from "../../src/hswm/effect-runtime/dist/semantic-context-loop-runtime.js"
import { withLocalActivationSession } from "../../src/hswm/effect-runtime/dist/semantic-context-read-session.js"
import { contextHash } from "../../src/hswm/effect-runtime/dist/semantic-context-domain.js"

const [phase, directory, blindDirectory, goldFile] = process.argv.slice(2)
const train = phase === "train"
assert.ok(["init","train","audit"].includes(phase) && directory && blindDirectory && (train === Boolean(goldFile)))
const here=import.meta.dirname, store=resolve(directory), blind=resolve(blindDirectory)
const sha=raw=>createHash("sha256").update(raw).digest("hex")
const take=x=>{if(x._tag==="Left")throw x.left;return x.right}
const bytes=x=>Buffer.from(JSON.stringify(x))
function pinned(path, digest){
  const raw=readFileSync(path)
  assert.equal(sha(raw),digest,"unexpected bytes for "+path)
  return raw
}
const lock=JSON.parse(readFileSync(join(here,"cohort.json")))
const protocol=JSON.parse(pinned(join(here,"protocol.jsonld"),lock.protocolSha256))
const options=protocol.wArms
assert.deepEqual(options,["title","lead"])
const cases=JSON.parse(pinned(join(blind,"cases.json"),lock.blindManifestSha256))
const trainingGrades=train?JSON.parse(pinned(goldFile,lock.goldSha256.train)):null
const schemaVersion="map-resolution-policy-v1", owner="owner:map-resolution", scope="isolated-map-retrieval", authorizationRef="map-study"
const roles=["subject","context","evidence"]
const schema={_tag:"HSWMCanonicalSchemaV2",contractVersion:"hswm-canonical-schema-contract/v2",schemaVersion,scientificStatus:"UNJUDGED",
  bootstrapTrustStatement:"Isolated routing study; only training observations can update the parent.",
  owners:[{address:owner,obligation:"Bind selected lookup outcomes to the map policy lineage."}],kinds:[
    {kind:"semantic_participant",form:"ENTITY",revisionPolicy:"SINGLETON",allowedOwners:[owner],minimumArity:0,referenceContracts:[]},
    {kind:"semantic_relation",form:"RELATION",revisionPolicy:"SINGLETON",allowedOwners:[owner],minimumArity:3,
      referenceContracts:[{referenceType:"hswm:semantic:role",roles:roles.map(role=>({role,minimum:1,maximum:1,targetKinds:["semantic_participant"]}))}]},
    {kind:"semantic_context_policy",form:"RELATION",revisionPolicy:"LINEAR",allowedOwners:[owner],minimumArity:1,referenceContracts:[
      {referenceType:"hswm:context-policy:scope",roles:[{role:"candidate-root",minimum:1,maximum:2,targetKinds:["semantic_relation"]}]},
      {referenceType:"hswm:reference:supersedes",roles:[{role:"hswm:role:predecessor",minimum:0,maximum:1,targetKinds:["semantic_context_policy"]}]}]}]}
const schemaBytes=take(canonicalAtomV2SchemaContentBytes(schema))
const key=(atomUid,revisionId=0)=>({schemaVersion,lineageId:"map",atomUid,revisionId})
const target=rev=>({key:key("policy:map",rev),owner,scope,authorizationRef,decidedAt:"2026-12-10T00:00:00.000Z"})
const spec=event=>({contract:"hswm-semantic-context-spec/v1",event,mandatoryRelationUids:[],maximumContextBytes:65536,
   candidates:options.map(id=>({id,summary:"Select two document references using the "+id+" map.",relationUids:["map:"+id]})),
   minimumConfidence:0,minimumMargin:0})
const config={encoderRevision:"declared-map-routing/v1",featureNames:protocol.features,alpha:protocol.alpha}
const tokens=s=>s.toLowerCase().match(/[a-z0-9]+/g)??[]

function seed(rt){return Effect.gen(function*(){
  assert.equal((yield* rt.snapshot).canonical.revision,0)
  const writes=[]
  function add(uid,kind,payload,mediaType,references=[]){return Effect.gen(function*(){
    const content=yield* rt.stageContent(mediaType,bytes(payload))
    writes.push({_tag:"CanonicalAtomV2",contractVersion:"hswm-canonical-atom/v2",key:key(uid),kind,responsibilityOwner:owner,content,references,
      lifecycle:"ADMITTED",provenance:{mode:"BOOTSTRAP",sourceRef:null,evidenceSha256:lock.protocolSha256}})
  })}
  yield* add("task","semantic_participant",{criterion:protocol.trainingReward,judge:protocol.criteriaOwner},"application/json")
  yield* add("context","semantic_participant",{dataset:protocol.sha256,protocol:lock.protocolSha256,observer:protocol.observationRole},"application/json")
  for(const arm of options){
    yield* add("source:"+arm,"semantic_participant",{arm,selectorSha256:protocol.selectorSha256},"application/json")
    const refs=["task","context","source:"+arm].map((uid,i)=>({referenceType:"hswm:semantic:role",role:roles[i],target:key(uid)}))
    yield* add("map:"+arm,"semantic_relation",{semanticText:"Open exactly the selected map, rank and return bound source sentences.",disposition:"delegate",
      uncertainty:"scored against external dataset labels",exceptionRefs:[],trace:null,outcome:null},"application/vnd.hswm.llm-semantic-relation-v1+json",refs)
  }
  const env=yield* Effect.forEach(writes,a=>describeCanonicalAtomV2Envelope(a).pipe(Effect.map(envelope=>({key:a.key,payload:a.content,envelope}))))
  yield* rt.submit(makeCanonicalAtomV2ContentBoundInput(sha(schemaBytes),{_tag:"CommitCanonicalAtomsV2",contractVersion:"hswm-canonical-transition/v2",
    transitionId:"map-initialize",expectedStateRevision:0,schemaVersion,actorClaim:owner,authorizationRef,scope,decidedAt:target(0).decidedAt,
    traceRef:null,readSet:[],writes,provenanceSha256:lock.protocolSha256},env))
  const plan=yield* prepareSemanticContext(rt,spec("initialize"))
  const proposal=yield* prepareActivationInitialization(rt,plan,config,target(0))
  yield* rt.submit(proposal.candidate)
})}

function evaluate(rt){return Effect.gen(function*(){
  const head=()=>Effect.gen(function*(){
    const snap=yield* rt.snapshot
    const latest=snap.canonical.atoms.filter(a=>a.key.atomUid==="policy:map").sort((a,b)=>b.key.revisionId-a.key.revisionId)[0]
    const plan=yield* prepareSemanticContext(rt,spec("read-head"))
    const opened=yield* readActivationPolicy(rt,plan,latest.key)
    return {revision:latest.key.revisionId,policySha256:latest.content.sha256,head:contextHash(snap.journalHead),feedbackSha256:opened.policy.feedbackSha256}
  })
  const start=yield* head(), rows=[]
  let revision=start.revision
  if(train) assert.equal(revision,0)
  const split=train?"train":"audit"
  for(const item of cases.filter(c=>c.split===split)){
    const raw=pinned(join(blind,item.id,"title.json"),item.maps.title)
    const query=tokens(item.question), padded=" "+query.join(" ")+" "
    const mentions=JSON.parse(raw).filter(([title])=>{const term=tokens(title).join(" ");return term && padded.includes(" "+term+" ")}).length
    const values=[1,Math.min(query.length/32,1),Math.min(mentions/2,1)]
    const event=JSON.stringify({caseId:item.id,questionSha256:sha(item.question),coarseMapSha256:item.maps.title,values})
    const plan=yield* prepareSemanticContext(rt,spec(event))
    let observed, arm, reward=null, observation=null
    const execution=yield* executeActivationLoop(rt,plan,{mode:train?"TRAIN":"AUDIT",decision:{policyKey:key("policy:map",revision),
      mode:train?"EXPLORE":"EXPLOIT",features:{encoderRevision:config.encoderRevision,eventSha256:contextHash(event),values}},
      target:target(revision+1),presentation:"execution_tail",cell:{base_url:"https://fixture.invalid/v1",model:"LOCAL_MAP_RETRIEVAL",max_tokens:512}},{
      http:{postJson:q=>Effect.sync(()=>{
        assert.equal(observed,undefined)
        const payload=JSON.parse(JSON.parse(Buffer.from(q.body)).messages[0].content.split("\n")[1])
        assert.equal(payload.event,event);assert.equal(payload.frames.length,1)
        const frame=payload.frames[0]
        arm=JSON.parse(frame.roles.find(r=>r.role==="evidence").contentUtf8).arm
        assert.ok(options.includes(arm));assert.equal(frame.relation.key.atomUid,"map:"+arm)
        const output=execFileSync("python3",["-B",join(here,"retrieval.py"),"read",blind,item.id,arm,"--prior-bytes",String(raw.byteLength)],
          {timeout:15000,maxBuffer:65536})
        observed=JSON.parse(output)
        assert.equal(observed.caseId,item.id);assert.equal(observed.arm,arm)
        return bytes({choices:[{message:{content:JSON.stringify({prediction:JSON.stringify(observed.returned),uncertainty:"local-tool-output:"+contextHash(observed)})}}]})
      })},
      evaluate:ex=>Effect.gen(function*(){
        assert.equal(ex.selection.candidateId,arm)
        assert.deepEqual(JSON.parse(ex.trace.prediction),observed.returned)
        if(train){
          const facts=trainingGrades[item.id], selected=new Set(observed.returned.map(x=>JSON.stringify(x)))
          reward=Number(facts.length>0 && facts.every(x=>selected.has(JSON.stringify(x))))
          observation=yield* rt.stageContent("application/json",bytes({caseId:item.id,trace:ex.trace.traceContent.sha256,selectedArm:arm,
            returned:observed.returned,trainingFacts:facts,trainingLabelFileSha256:lock.goldSha256.train,criterion:protocol.trainingReward,reward}))
        }
        return {reward,observed:observation?.sha256??"audit evidence sealed before grading",source:protocol["@id"],continue:true}
      }),
      admit:p=>rt.submit(p.candidate)
    })
    const selected=execution.execution.selection, trace=execution.execution.trace
    assert.ok(trace && selected.policyKey.revisionId===revision)
    const row={caseId:item.id,arm,revision,policySha256:selected.policyContent.sha256,mode:selected.mode,values,
      scores:selected.scores.map(s=>({candidate:s.candidateId,mean:s.mean,score:s.score})),
      traceSha256:trace.traceContent.sha256,wireSha256:trace.transport.request.sha256,toolResult:observed}
    if(train){
      assert.equal(execution.readback.atom.key.revisionId,++revision)
      const ref=execution.proposal.outcomeContent
      const feedback=JSON.parse(Buffer.from(yield* rt.readContent(ref)))
      assert.equal(feedback.observed,observation.sha256);assert.equal(feedback.traceContent.sha256,trace.traceContent.sha256)
      Object.assign(row,{reward,observationSha256:observation.sha256,feedbackSha256:ref.sha256,successorSha256:execution.readback.atom.content.sha256})
    } else assert.ok(execution.proposal===null && execution.readback===null)
    rows.push(row)
  }
  const end=yield* head()
  if(!train)assert.deepEqual(end,start)
  return {pid:process.pid,parent:process.ppid,start,end,rows}
})}
const result=await Effect.runPromise(Effect.gen(function*(){
  const base=yield* CanonicalAtomV2DurableRuntime
  if(phase==="init"){yield* seed(base);return {initialized:true}}
  const session=yield* withLocalActivationSession(store,base,evaluate)
  return {...session.result,sessionReads:session.reads}
}).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(store,"map-resolution",schemaBytes,
  phase==="audit"?[]:[{authorizationRef,schemaVersion,schemaContentSha256:sha(schemaBytes),scopes:[scope]}])),Effect.provide(NodePosixFileSystemLive)))
console.log(JSON.stringify(result))
