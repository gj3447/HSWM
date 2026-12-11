/** Offline fixture for the native owner, transport and evaluator ports. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { Effect } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js"
import { canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js"
import { NodePosixFileSystemLive } from "../../src/hswm/effect-runtime/dist/effect-posix-filesystem.js"
import { contextHash } from "../../src/hswm/effect-runtime/dist/semantic-context-domain.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/dist/semantic-context-runtime.js"
import { prepareActivationInitialization } from "../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js"
import { executeActivationLoop } from "../../src/hswm/effect-runtime/dist/semantic-context-loop-runtime.js"
import { withLocalActivationSession } from "../../src/hswm/effect-runtime/dist/semantic-context-read-session.js"

export const owner = "owner:rule-history-fixture"
const schemaVersion = "rule-history/v1", scope = "local-fixture", authorizationRef = "fixture-only"
export const lineage = "rule-history"
export const key = (atomUid, revisionId = 0) => ({ schemaVersion, lineageId: lineage, atomUid, revisionId })
export const policyKey = rev => key("policy:rules", rev)
export const target = rev => ({key: policyKey(rev), owner, authorizationRef, scope, decidedAt: "2026-12-11T00:00:00.000Z"})
const bytes = value => Buffer.from(JSON.stringify(value))
export const take = either => { if (either._tag === "Left") throw either.left; return either.right }
const roles = ["subject", "context", "evidence", "exception"]
export const schema = {
  _tag:"HSWMCanonicalSchemaV2", contractVersion:"hswm-canonical-schema-contract/v2", schemaVersion, scientificStatus:"UNJUDGED",
  bootstrapTrustStatement:"Local two-field deterministic parser integration fixture.", owners:[{address:owner,obligation:"Fixture store only"}],
  kinds:[
    {kind:"semantic_participant",form:"ENTITY",revisionPolicy:"SINGLETON",allowedOwners:[owner],minimumArity:0,referenceContracts:[]},
    {kind:"semantic_relation",form:"RELATION",revisionPolicy:"SINGLETON",allowedOwners:[owner],minimumArity:4,
      referenceContracts:[{referenceType:"hswm:semantic:role",roles:roles.map(role=>({role,minimum:1,maximum:1,targetKinds:["semantic_participant"]}))}]},
    {kind:"semantic_context_policy",form:"RELATION",revisionPolicy:"LINEAR",allowedOwners:[owner],minimumArity:1,referenceContracts:[
      {referenceType:"hswm:context-policy:scope",roles:[{role:"candidate-root",minimum:1,maximum:2,targetKinds:["semantic_relation"]}]},
      {referenceType:"hswm:reference:supersedes",roles:[{role:"hswm:role:predecessor",minimum:0,maximum:1,targetKinds:["semantic_context_policy"]}]}]}]
}
const schemaBytes = take(canonicalAtomV2SchemaContentBytes(schema))
const schemaHash = createHash("sha256").update(schemaBytes).digest("hex")
export const names = ["legacy", "current"]
export const original = field => "Read the " + field + " field. Return MISSING if it is absent."
export const spec = event => ({contract:"hswm-semantic-context-spec/v1", event, mandatoryRelationUids:[],
  candidates:names.map(id=>({id,summary:original(id),relationUids:["rule:"+id]})),
  maximumContextBytes:65536,minimumConfidence:0,minimumMargin:0})
const config = {encoderRevision:"hswm-rule-context-id/v1",featureNames:["modern","archive"],alpha:3}
export const decision = (_event, rev, mode = "EXPLOIT") => ({policyKey:policyKey(rev), mode, features:"CONTEXT_ID"})
export const probe = context => JSON.stringify({contextId:context,case:"held-out",record:{[context==="modern"?"current":"legacy"]:"kept"}})

export const inStore = (root, writable, use) => Effect.runPromise(Effect.gen(function* () {
  const base = yield* CanonicalAtomV2DurableRuntime
  return (yield* withLocalActivationSession(root,base,use)).result
}).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(root,lineage,schemaBytes,writable ? [
  {authorizationRef,schemaVersion,schemaContentSha256:schemaHash,scopes:[scope]}] : [])),Effect.provide(NodePosixFileSystemLive)))

export function initialize(rt, initialSpec = spec(probe("modern"))) { return Effect.gen(function* () {
  const writes = []
  function add(uid,kind,value,mediaType,references=[]) { return Effect.gen(function* () {
    const content = yield* rt.stageContent(mediaType,bytes(value))
    writes.push({_tag:"CanonicalAtomV2",contractVersion:"hswm-canonical-atom/v2",key:key(uid),kind,
      responsibilityOwner:owner,content,references,lifecycle:"ADMITTED",
      provenance:{mode:"BOOTSTRAP",sourceRef:null,evidenceSha256:content.sha256}})
  }) }
  for (const name of names) {
    const sources = ["Return the requested record value.", ["modern","archive"], { readField:name }, "Missing field yields MISSING."]
    for (const [i,role] of roles.entries()) yield* add(name+":"+role,"semantic_participant",sources[i],"application/json")
    yield* add("rule:"+name,"semantic_relation",{semanticText:original(name),disposition:"predict",uncertainty:"fixture",
      exceptionRefs:[name+":exception"],trace:null,outcome:null},"application/vnd.hswm.llm-semantic-relation-v1+json",
      roles.map(role=>({referenceType:"hswm:semantic:role",role,target:key(name+":"+role)})))
  }
  const envelopes=yield* Effect.forEach(writes,a=>describeCanonicalAtomV2Envelope(a).pipe(Effect.map(envelope=>({key:a.key,payload:a.content,envelope}))))
  yield* rt.submit(makeCanonicalAtomV2ContentBoundInput(schemaHash,{_tag:"CommitCanonicalAtomsV2",contractVersion:"hswm-canonical-transition/v2",
    transitionId:"seed-rule-history",expectedStateRevision:0,schemaVersion,actorClaim:owner,authorizationRef,scope,
    decidedAt:target(0).decidedAt,traceRef:null,readSet:[],writes,provenanceSha256:contextHash(names.map(original))},envelopes))
  const plan=yield* prepareSemanticContext(rt,initialSpec)
  const init=yield* prepareActivationInitialization(rt,plan,config,target(0))
  yield* rt.submit(init.candidate)
})}

export function applyRule(rt, event, rev, train, explore=false, expected="kept") { return Effect.gen(function* () {
  const plan=yield* prepareSemanticContext(rt,spec(event))
  const result=yield* executeActivationLoop(rt,plan,{decision:decision(event,rev,explore?"EXPLORE":"EXPLOIT"),
    mode:train?"TRAIN":"AUDIT",target:target(rev+1),presentation:"execution_tail",
    cell:{base_url:"https://fixture.invalid/v1",model:"LOCAL_FIELD_READER",max_tokens:128}},{
    http:{postJson:wire=>Effect.sync(()=>{
      const payload=JSON.parse(JSON.parse(Buffer.from(wire.body)).messages[0].content.split("\n")[1])
      assert.equal(payload.event,event)
      const frame=payload.frames[0]
      const {readField}=JSON.parse(frame.roles.find(r=>r.role==="evidence").contentUtf8)
      assert.equal(frame.relation.semantic.semanticText,original(readField))
      const prediction=JSON.parse(payload.event).record[readField] ?? "MISSING"
      return bytes({choices:[{message:{content:JSON.stringify({prediction,uncertainty:"deterministic parser"})}}]})
    })},
    evaluate:ex=>Effect.succeed({reward: expected === null ? null : Number(expected===ex.trace.prediction),source:"fixture:independent-exact-value",
      observed:expected ?? "unknown",continue:true}),
    admit:p=>rt.submit(p.candidate)
  })
  const updated=train && expected !== null
  assert.equal(result.status,train ? (updated ? "UPDATED" : "NO_UPDATE") : "AUDITED")
  if(updated) assert.equal(result.readback.atom.key.revisionId,rev+1)
  return {event,revision:rev,nextRevision:updated?rev+1:rev,status:result.status,selected:result.execution.selection.candidateId,
    reward:result.assessment.reward, prediction:result.execution.trace.prediction, trace:result.execution.trace.traceContent,
    outcome:result.outcomeContent, parent:result.execution.selection.policyContent.sha256,
    successor:result.readback?.atom.content.sha256 ?? result.execution.selection.policyContent.sha256}
})}
