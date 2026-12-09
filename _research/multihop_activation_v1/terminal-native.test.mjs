/** One actual native AUDIT traversal with a scripted, socket-free response; no measured model performance. */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeMemoryLayerForTest } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-durable-runtime.js"
import { canonicalAtomV2SchemaContentBytes, decodeCanonicalAtomV2SchemaContent } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-content-bound.js"
import { executeEvidenceTraversal } from "../../src/hswm/effect-runtime/dist/semantic-context-evidence-runtime.js"
import { evidenceExampleSchema, evidenceExampleKey, evidenceExampleTarget, evidenceExampleConfig, seedEvidenceExample } from "../../src/hswm/effect-runtime/dist/semantic-context-evidence-example.js"
import { contextHash } from "../../src/hswm/effect-runtime/dist/semantic-context-domain.js"
import { renderContextPrompt } from "../../src/hswm/effect-runtime/dist/semantic-context-presentation-domain.js"
import { BoundedSubprocess } from "../../src/hswm/effect-runtime/dist/effect-bounded-subprocess.js"
import { cases, definitions } from "./evidence-corpus.mjs"
import { compileTerminalCriteria, gradeTerminal, verifiedTerminalAction } from "./terminal-evidence.mjs"

test("native ANSWERED can have the right color with two missing premises in the actual request", async () => {
  const criterion = JSON.parse(readFileSync(new URL("./terminal-criteria.v1.jsonld",import.meta.url),"utf8"))
  const rules = compileTerminalCriteria(criterion,cases,definitions)
  const item = cases.find(c=>c.id==="test-luma-signal")
  const root = definitions.find(n=>n.id==="root")
  const node = {id:root.id,source:root.source,ancestors:[],edges:[],navigation:{
    schema:"usl-agent-context/v1",focus:"root",planDigest:"sha256:"+"a".repeat(64),links:[],paths:[],meanings:[],
    interpretation:{semanticTruth:"NOT_EVALUATED",reachability:"NOT_OBSERVED",execution:"NOT_PLANNED"},
  }}
  const schemaBytes = Either.getOrThrow(canonicalAtomV2SchemaContentBytes(evidenceExampleSchema))
  const schemaPin = Either.getOrThrow(decodeCanonicalAtomV2SchemaContent(schemaBytes)).binding.content.sha256
  const layer = makeCanonicalAtomV2DurableRuntimeMemoryLayerForTest("terminal-test",schemaBytes,[{
    authorizationRef:"traversal-example", schemaVersion:evidenceExampleSchema.schemaVersion,
    schemaContentSha256:schemaPin, scopes:["isolated-example"],
  }])
  const result = await Effect.runPromise(Effect.gen(function* () {
    const runtime=yield* CanonicalAtomV2DurableRuntime
    yield* seedEvidenceExample(runtime,[node])
    const before=(yield* runtime.snapshot).canonical.revision
    const wire=[]
    const run=yield* executeEvidenceTraversal(runtime,{
      entry:evidenceExampleKey("step:root"),question:item.question,mode:"AUDIT",maximumHops:3,
      maximumEvidenceBytes:8192,maximumWireBytes:393216,
      cell:{base_url:"https://fixture.invalid/v1",model:"SCRIPTED_NOT_PROVIDER",max_tokens:512},
    },{
      http:{postJson:request=>Effect.sync(()=>{
        wire.push(JSON.parse(new TextDecoder().decode(request.body)))
        const action={action:"ANSWER",answer:"amber",citations:[{sourceId:"root",quote:"Luma was made by Iven"}]}
        return new TextEncoder().encode(JSON.stringify({choices:[{message:{content:JSON.stringify({
          prediction:JSON.stringify(action),uncertainty:"scripted",
        })}}]}))
      })},
      features:plan=>Effect.succeed({encoderRevision:evidenceExampleConfig.encoderRevision,
        eventSha256:contextHash(plan.spec.event),values:[1,0.1,0,0]}),
      target:key=>evidenceExampleTarget(key.atomUid,key.revisionId+1),
      admit:()=>Effect.die("AUDIT cannot admit"),
      evaluate:()=>Effect.succeed({reward:0,observed:"SCRIPTED_TEST",source:"SCRIPTED_TEST",continue:true}),
    })
    assert.equal(run.status,"ANSWERED");assert.equal(wire.length,1)
    assert.equal((yield* runtime.snapshot).canonical.revision,before)
    const read=ref=>runtime.readContent(ref).pipe(Effect.map(b=>JSON.parse(new TextDecoder().decode(b))))
    const receipt=yield* read(run.receiptContent)
    const trace=yield* read(receipt.hops.at(-1).trace)
    const request=yield* read(trace.requestContent), response=yield* read(trace.responseContent)
    assert.equal(request.prompt,wire[0].messages[0].content)
    const prompt=yield* renderContextPrompt(request.assembly,"source_evidence_tail")
    const corpus=new Map(definitions.map(n=>[n.id,n.source]))
    const observed=verifiedTerminalAction(receipt,request,response.prediction,prompt,corpus,id=>evidenceExampleKey("source:"+id))
    assert.deepEqual([...observed.presented.keys()],["root"])
    return gradeTerminal(rules.get(item.id),receipt.status,receipt.answer,observed.action,observed.presented)
  }).pipe(Effect.provide(layer),Effect.provideService(BoundedSubprocess,{observe:()=>Effect.die("no subprocess")})))
  assert.equal(result.scalarCorrect,true)
  assert.equal(result.qualifiedCorrect,false)
  assert.equal(result.reason,"INCOMPLETE_LITERAL_CHAIN")
  assert.equal(result.missingFactIds.length,2)
})
