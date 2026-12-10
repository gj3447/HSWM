/** One OS process and one isolated store. Lower replies are verified archived forecasts, never provider calls. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js"
import { canonicalAtomV2SchemaContentBytes, describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js"
import { NodePosixServicesLive } from "../../src/hswm/effect-runtime/dist/effect-posix-services.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/dist/semantic-context-runtime.js"
import { executeMatchedActivations, prepareMatchedActivationLearning, executeContextActivation, prepareActivationInitialization, prepareActivationLearning, readActivationPolicy } from "../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js"
import { contextHash } from "../../src/hswm/effect-runtime/dist/semantic-context-domain.js"

const [phase, directory] = process.argv.slice(2)
assert.ok(["warm", "fit", "audit"].includes(phase) && directory && process.argv.length === 4)
const packet = JSON.parse(readFileSync(0, "utf8"))
const conditioned = packet.profile === "syntax-goal/v1"
const extended = conditioned || packet.profile === "export-function/v1"
assert.ok(extended || packet.profile === undefined)
const extract = extended ? (await import("./export-function-feature.mjs")).exportFeatures : null
if (extended) assert.equal(typeof packet.exposeFeature, "boolean")
const matched = packet.matchedMode
if (matched !== undefined) assert.ok(phase === "fit" && extended && packet.exposeFeature && ["repeat","complement"].includes(matched))
const audit = phase === "audit"
if (conditioned) assert.equal(typeof packet.exposeGoal,"boolean")
assert.equal(packet.rows.length, {warm:8, fit:16, audit:conditioned ? 35 : extended ? 25 : 15}[phase])
assert.equal(new Set(packet.rows.map(row => conditioned ? JSON.stringify([row.sha,row.requestedGoal]) : row.sha)).size, packet.rows.length)
const branches = ["bias", "contextual"]
const scope = "isolated-syntax-adaptation", owner = "owner:syntax-adaptation"
const authorizationRef = "syntax-adaptation-research", schemaVersion = conditioned ? "syntax-goal-conditioned-v1" : extended ? "syntax-export-function-v1" : "syntax-adaptation-v1"
const roleRef = "hswm:semantic:role"
const bytes = x => Buffer.from(JSON.stringify(x))
const parse = b => JSON.parse(Buffer.from(b).toString("utf8"))
const sha = b => createHash("sha256").update(b).digest("hex")
const key = (atomUid, revisionId=0) => ({schemaVersion, lineageId:"upper-adaptation", atomUid, revisionId})
const target = revision => ({key:key("policy:upper",revision), owner, authorizationRef, scope, decidedAt:"2026-12-09T00:00:00.000Z"})
// Same relation and linear policy contracts as the published scaled-coalition upper experiment.
const schema = {
  _tag:"HSWMCanonicalSchemaV2", contractVersion:"hswm-canonical-schema-contract/v2", schemaVersion,
  scientificStatus:"UNJUDGED", bootstrapTrustStatement:"Isolated upper routing with recorded lower forecasts.",
  owners:[{address:owner, obligation:"Own the isolated policy and its experiment sources."}],
  kinds:[
    {kind:"semantic_participant",form:"ENTITY",revisionPolicy:"SINGLETON",allowedOwners:[owner],minimumArity:0,referenceContracts:[]},
    {kind:"semantic_relation",form:"RELATION",revisionPolicy:"SINGLETON",allowedOwners:[owner],minimumArity:3,
      referenceContracts:[{referenceType:roleRef,roles:["subject","context","evidence"].map(role=>({
        role,minimum:1,maximum:1,targetKinds:["semantic_participant"]}))}]},
    {kind:"semantic_context_policy",form:"RELATION",revisionPolicy:"LINEAR",allowedOwners:[owner],minimumArity:1,
      referenceContracts:[
        {referenceType:"hswm:context-policy:scope",roles:[{role:"candidate-root",minimum:1,maximum:2,targetKinds:["semantic_relation"]}]},
        {referenceType:"hswm:reference:supersedes",roles:[{role:"hswm:role:predecessor",minimum:0,maximum:1,targetKinds:["semantic_context_policy"]}]}]}
  ]
}
const schemaBytes = Either.getOrThrow(canonicalAtomV2SchemaContentBytes(schema))
const grant = {authorizationRef, schemaVersion, schemaContentSha256:sha(schemaBytes), scopes:[scope]}
const config = {encoderRevision:conditioned ? "scaled/node-syntax-goal/v1" : extended ? "scaled/node-export-function/v1" : "scaled/node-export-template-delegation/v1",
  featureNames:["bias","exportInCjs","exportInsideTemplate", ...(extended ? ["directExportFunction"] : []), ...(conditioned ? ["goalCode"] : [])], alpha:1}
const spec = event => ({contract:"hswm-semantic-context-spec/v1",event,mandatoryRelationUids:[],
  candidates:branches.map(id=>({id,summary:"Delegate to "+id,relationUids:["delegate:"+id]})),
  maximumContextBytes:65536,minimumConfidence:0,minimumMargin:0})

function seed(runtime) {
  return Effect.gen(function* () {
    assert.equal((yield* runtime.snapshot).canonical.revision,0)
    const lock = yield* runtime.stageContent("application/json",bytes(packet.bindings))
    const writes = []
    function atom(id,kind,payload,references=[],media="application/json") {
      return Effect.gen(function* () {
        const content = yield* runtime.stageContent(media,bytes(payload))
        writes.push({_tag:"CanonicalAtomV2",contractVersion:"hswm-canonical-atom/v2",key:key(id),kind,
          responsibilityOwner:owner,content,references,lifecycle:"ADMITTED",
          provenance:{mode:"BOOTSTRAP",sourceRef:null,evidenceSha256:lock.sha256}})
      })
    }
    yield* atom("subject","semantic_participant",{condition:"syntax-check",upperBudget:1})
    yield* atom("context","semantic_participant",{recordings:Object.keys(packet.bindings),lock})
    for (const b of branches) {
      const identities = Object.fromEntries(Object.entries(packet.bindings).map(([origin, lower]) => [origin, lower[b]]))
      yield* atom("evidence:"+b,"semantic_participant",{branch:b,identities})
      const refs = [["subject","subject"],["context","context"],["evidence","evidence:"+b]]
      yield* atom("delegate:"+b,"semantic_relation",{semanticText:"Request one bound lower forecast.",
        disposition:"delegate",uncertainty:"measured by independent syntax check",exceptionRefs:[],trace:null,outcome:null},
        refs.map(([role,id])=>({referenceType:roleRef,role,target:key(id)})),
        "application/vnd.hswm.llm-semantic-relation-v1+json")
    }
    const envelopes = yield* Effect.forEach(writes, a=>describeCanonicalAtomV2Envelope(a).pipe(
      Effect.map(envelope=>({key:a.key,payload:a.content,envelope}))))
    yield* runtime.submit(makeCanonicalAtomV2ContentBoundInput(sha(schemaBytes),{
      _tag:"CommitCanonicalAtomsV2",contractVersion:"hswm-canonical-transition/v2",transitionId:"seed-upper-adaptation",
      expectedStateRevision:0,schemaVersion,actorClaim:owner,authorizationRef,scope,decidedAt:target(0).decidedAt,
      traceRef:null,readSet:[],writes,provenanceSha256:lock.sha256
    },envelopes))
    const plan = yield* prepareSemanticContext(runtime, spec("initialize"))
    const proposal = yield* prepareActivationInitialization(runtime,plan,config,target(0))
    yield* runtime.submit(proposal.candidate)
  })
}

const task = Effect.gen(function* () {
  const runtime = yield* CanonicalAtomV2DurableRuntime
  if (phase === "warm") yield* seed(runtime)
  let revision = packet.start?.revision ?? 0
  const inspect = (revision) => Effect.gen(function* () {
    const plan = yield* prepareSemanticContext(runtime,spec("inspect"))
    const {atom,policy} = yield* readActivationPolicy(runtime,plan,key("policy:upper",revision))
    const snapshot = yield* runtime.snapshot
    return {revision:atom.key.revisionId,policySha256:atom.content.sha256,head:snapshot.journalHead.sha256,
      feedbackSha256:policy.feedbackSha256,visits:policy.arms.map(a=>a.observations)}
  })
  const start = yield* inspect(revision)
  if (packet.start) assert.deepEqual(start,packet.start)
  const rows = []
  for (const row of packet.rows) {
    assert.equal(Object.hasOwn(row,"observation"),!audit)
    const goal = conditioned ? row.requestedGoal : phase === "warm" ? "commonjs" : "module"
    assert.ok(["commonjs","module"].includes(goal))
    if (conditioned && !audit) assert.equal(row.observation.goal,goal)
    let exportInCjs = 1
    let feature = null, exposed = 0
    if (extract) {
      assert.equal(sha(Buffer.from(row.source,"utf8")),row.sha)
      feature = extract(row.source)
      exportInCjs = feature.exportInCjs
      if (!conditioned) assert.equal(exportInCjs,1)
      assert.equal(feature.inside,row.inside)
      assert.equal(feature.directFunction,row.directFunction)
      exposed = packet.exposeFeature ? feature.directFunction : 0
      if (phase === "warm") assert.equal(packet.exposeFeature,false)
    }
    const goalCode = conditioned && packet.exposeGoal ? (goal === "module" ? 1 : -1) : 0
    const values = [1,exportInCjs,row.inside, ...(feature ? [exposed] : []), ...(conditioned ? [goalCode] : [])]
    const event = JSON.stringify({sourceSha256:row.sha,goal,exportInCjs,exportInsideTemplate:row.inside,
      ...(feature ? {directExportFunction:exposed} : {}), ...(conditioned ? {goalCode} : {}),recording:row.recording})
    const plan = yield* prepareSemanticContext(runtime,spec(event))
    let used, calls = 0
    const http = {postJson: request => Effect.sync(()=>{
      assert.ok(++calls <= (matched ? 2 : 1))
      const wire = parse(request.body)
      const payload = JSON.parse(matched ? wire.messages[0].content.split("\n")[1] : wire.messages[0].content)
      assert.equal(payload.event,event)
      assert.equal(payload.frames.length,1)
      const frame = payload.frames[0], b = frame.relation.key.atomUid.replace(/^delegate:/,"")
      const evidence = JSON.parse(frame.roles.find(p=>p.role==="evidence").contentUtf8)
      assert.equal(evidence.branch,b)
      assert.deepEqual(evidence.identities[row.recording],packet.bindings[row.recording][b])
      used = row.forecasts[b]
      assert.ok(used, "The selected delegate has no recorded response on this input")
      return bytes({choices:[{message:{content:JSON.stringify({prediction:used.prediction,uncertainty:"recorded lower:"+used.trace})}}]})
    })}
    const selection = {policyKey:key("policy:upper",revision),mode:audit?"EXPLOIT":"EXPLORE",
      features:conditioned ? "EVENT_FIELDS" : {encoderRevision:config.encoderRevision,eventSha256:contextHash(event),values}}
    const cell = {base_url:"https://fixture.invalid/v1",model:"ARCHIVED_DELEGATE",max_tokens:128}
    if (matched) {
      const pair = yield* executeMatchedActivations(runtime,plan,selection,matched,cell,http)
      assert.equal(calls,2)
      const observation = yield* runtime.stageContent("application/vnd.hswm.matched-binary-observation-v1+json",bytes({
        contract:"hswm-matched-binary-observation/v1", planSha256:plan.planSha256, eventSha256:contextHash(event),
        output:row.observation.pass ? "1" : "0", evaluator:"node:v24.20.0:--check:"+row.observation.goal
      }))
      if (conditioned) {
        const measured = parse(yield* runtime.readContent(observation))
        assert.equal(measured.evaluator,"node:v24.20.0:--check:"+goal)
        assert.equal(measured.eventSha256,contextHash(event))
      }
      const feedback = {mode:matched, first:pair.first.trace.traceContent, second:pair.second.trace.traceContent, observation}
      const proposal = yield* prepareMatchedActivationLearning(runtime,plan,feedback,target(revision+1))
      const slots = [pair.first,pair.second].map((ex,i)=>{
        const b=ex.selection.candidateId, lower=row.forecasts[b]
        if (conditioned) {
          assert.equal(ex.selection.featureSource,"EVENT_FIELDS")
          assert.deepEqual(ex.selection.features.values,values)
        }
        assert.equal(ex.trace.prediction,lower.prediction)
        assert.equal(ex.trace.uncertainty,"recorded lower:"+lower.trace)
        assert.equal(proposal.observations[i].candidateId,b)
        return {branch:b, prediction:ex.trace.prediction, reward:proposal.observations[i].reward,
          executionId:ex.trace.executionId, upperTrace:ex.trace.traceContent.sha256, lowerTrace:lower.trace,
          request:ex.trace.requestContent.sha256, wireRequest:ex.trace.transport.request.sha256, wireResponse:ex.trace.transport.response.sha256}
      })
      const commit = yield* runtime.submit(proposal.candidate)
      assert.deepEqual(commit.receipt.commit.receipt.writeSet,[key("policy:upper",revision+1)])
      const updated = yield* inspect(revision+1)
      assert.equal(updated.feedbackSha256,proposal.outcomeContent.sha256)
      rows.push({sha:row.sha, ...(conditioned ? {requestedGoal:goal} : {}), revision, policy:pair.first.selection.policyContent.sha256, values,
        scores:pair.first.selection.scores.map(({candidateId,score})=>({candidateId,score})), slots, plan:plan.planSha256,
        oracle:row.observation.goal, observedPass:row.observation.pass, measurement:observation.sha256,
        feedback:updated.feedbackSha256, successor:updated.policySha256})
      revision++
      continue
    }
    const execution = yield* executeContextActivation(runtime,plan,selection,cell,http)
    const trace = execution.trace
    assert.ok(trace && used && calls === 1)
    assert.equal(trace.prediction,used.prediction)
    const stored = parse(yield* runtime.readContent(trace.traceContent))
    const originalRequest = parse(yield* runtime.readContent(stored.requestContent))
    assert.deepEqual(originalRequest.assembly.selection.policyKey,selection.policyKey)
    assert.equal(originalRequest.assembly.selection.policyContent.sha256,execution.selection.policyContent.sha256)
    if (conditioned) {
      assert.equal(execution.selection.featureSource,"EVENT_FIELDS")
      assert.deepEqual(execution.selection.features.values,values)
    }
    const result = {sha:row.sha,...(conditioned ? {requestedGoal:goal} : {}),revision,policy:execution.selection.policyContent.sha256,
      branch:execution.selection.candidateId,prediction:trace.prediction,lowerTrace:used.trace,
      inputTrace:used.upperTrace,upperTrace:trace.traceContent.sha256,request:stored.requestContent.sha256,
      ...(feature ? {values,measuredFunction:feature.directFunction,
        scores:execution.selection.scores.map(({candidateId,score})=>({candidateId,score}))} : {})}
    if (!audit) {
      const reward = Number((trace.prediction === "1") === row.observation.pass)
      const observation = yield* runtime.stageContent("application/json",bytes({sha:row.sha,goal:row.observation.goal,
        pass:row.observation.pass,lowerTrace:used.trace,recording:row.recording,upperTrace:result.upperTrace}))
      const proposal = yield* prepareActivationLearning(runtime,plan,{traceContent:trace.traceContent,reward,
        observed:row.observation.pass?"1":"0",source:"node:--check:sha256:"+observation.sha256},target(++revision))
      const commit = yield* runtime.submit(proposal.candidate)
      assert.deepEqual(commit.receipt.commit.receipt.writeSet,[key("policy:upper",revision)])
      const updated = yield* inspect(revision)
      assert.equal(updated.feedbackSha256,proposal.outcomeContent.sha256)
      Object.assign(result,{reward,oracle:row.observation.goal,observedPass:row.observation.pass,measurement:observation.sha256,
        feedback:proposal.outcomeContent.sha256,successor:updated.policySha256})
    }
    rows.push(result)
  }
  const end = yield* inspect(revision)
  if (audit) assert.deepEqual(start,end)
  return {pid:process.pid,parentPid:process.ppid,phase,start,end,rows}
})
const layer = makeCanonicalAtomV2DurableRuntimeFileLayer(directory,"syntax-adaptation",schemaBytes,audit?[]:[grant])
const result = await Effect.runPromise(task.pipe(Effect.provide(layer),Effect.provide(NodePosixServicesLive)))
console.log(JSON.stringify(result))
