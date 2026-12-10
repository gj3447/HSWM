/** Read the two existing policies through the native read-only store on previously unused questions. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { Effect } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/dist/semantic-context-runtime.js"
import { readActivationPolicy, selectContextActivation } from "../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js"
import { NodePosixFileSystemLive } from "../../src/hswm/effect-runtime/dist/effect-posix-filesystem.js"
import { withLocalActivationSession } from "../../src/hswm/effect-runtime/dist/semantic-context-read-session.js"
import { contextHash } from "../../src/hswm/effect-runtime/dist/semantic-context-domain.js"

const [arm,rawStore,rawBlind]=process.argv.slice(2)
assert.ok(["frozen","learned"].includes(arm) && rawStore && rawBlind && process.argv.length===5)
const root=resolve(import.meta.dirname,"../.."),store=resolve(rawStore),blind=resolve(rawBlind)
const sha=b=>createHash("sha256").update(b).digest("hex")
function bytes(path,pin){const b=readFileSync(path);assert.equal(sha(b),pin);return b}
const program=JSON.parse(readFileSync(join(import.meta.dirname,"protocol.jsonld")))
const pin=program["prov:wasDerivedFrom"]["@id"].slice("urn:sha256:".length)
const prior=JSON.parse(bytes(join(root,"evidence/hswm_map_resolution_2026-12-10",pin+".jsonld"),pin))
for(const b of prior.executionPins.filter(p=>p.path.startsWith("src/hswm/effect-runtime/dist/")))bytes(join(root,b.path),b.sha256)
const expected=prior.nativeStarts[arm]
const lock=JSON.parse(readFileSync(join(import.meta.dirname,"cohort.json")))
bytes(join(import.meta.dirname,"protocol.jsonld"),lock.protocolSha256)
const cases=JSON.parse(bytes(join(blind,"cases.json"),lock.blindSha256))
assert.deepEqual(cases.map(c=>c.id),lock.cases.map(c=>c.caseId))
const bindings=readdirSync(join(store,"schema-bindings"))
assert.equal(bindings.length,1)
const binding=JSON.parse(readFileSync(join(store,"schema-bindings",bindings[0])))
assert.equal(binding.schemaVersion,"map-resolution-policy-v1")
const schemaBytes=bytes(join(store,"objects",binding.content.sha256),binding.content.sha256)
const key={schemaVersion:binding.schemaVersion,lineageId:"map",atomUid:"policy:map",revisionId:expected.revision}
const spec=event=>({contract:"hswm-semantic-context-spec/v1",event,mandatoryRelationUids:[],maximumContextBytes:65536,
  candidates:["title","lead"].map(id=>({id,summary:"Select two document references using the "+id+" map.",relationUids:["map:"+id]})),
  minimumConfidence:0,minimumMargin:0})
const tokens=s=>s.toLowerCase().match(/[a-z0-9]+/g)??[]

const result=await Effect.runPromise(Effect.gen(function*(){
  const base=yield* CanonicalAtomV2DurableRuntime
  const session=yield* withLocalActivationSession(store,base,rt=>Effect.gen(function*(){
    const start=yield* rt.snapshot;assert.equal(contextHash(start.journalHead),expected.head)
    const opened=yield* readActivationPolicy(rt,yield* prepareSemanticContext(rt,spec("read-head")),key)
    assert.equal(opened.atom.content.sha256,expected.policySha256)
    assert.equal(opened.policy.feedbackSha256,expected.feedbackSha256)
    const rows=[]
    for(const cueMode of program.cueModes) for(const [i,c] of cases.entries()){
      const raw=bytes(join(blind,c.id,"title.json"),c.maps.title)
      const words=tokens(c.question), padded=" "+words.join(" ")+" "
      const n=JSON.parse(raw).filter(([title])=>{const s=tokens(title).join(" ");return s && padded.includes(" "+s+" ")}).length
      const values=[1,Math.min(words.length/32,1),Math.min(n/2,1)]
      assert.equal(sha(c.question),lock.cases[i].questionSha256)
      const event=JSON.stringify({caseId:c.id,questionSha256:sha(c.question),coarseMapSha256:c.maps.title,values})
      const plan=yield* prepareSemanticContext(rt,spec(event))
      const sel=yield* selectContextActivation(rt,plan,{policyKey:key,mode:"EXPLOIT",features:{
        encoderRevision:"declared-map-routing/v1",eventSha256:contextHash(event),values}})
      assert.equal(sel.policyContent.sha256,expected.policySha256)
      rows.push({caseId:c.id,cueMode,selected:sel.candidateId,mode:sel.mode,revision:key.revisionId,policySha256:sel.policyContent.sha256,
        planSha256:plan.planSha256,eventSha256:sel.features.eventSha256,mapSha256:c.maps.title,featureBytes:raw.byteLength,values,
        decisionSha256:contextHash(sel),scores:sel.scores.map(s=>({candidate:s.candidateId,mean:s.mean,score:s.score}))})
    }
    assert.equal(contextHash(start),contextHash(yield* rt.snapshot))
    return {arm,pid:process.pid,parent:process.ppid,head:contextHash(start.journalHead),stateRevision:start.canonical.revision,rows}
  }))
  assert.equal(session.reads.nativeSubmissions,0)
  return session.result
}).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(store,"map-resolution",schemaBytes,[])),Effect.provide(NodePosixFileSystemLive)))
console.log(JSON.stringify(result))
