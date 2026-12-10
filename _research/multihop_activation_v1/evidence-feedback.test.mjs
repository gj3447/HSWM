import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import test from "node:test"
import { cases, definitions } from "./evidence-corpus.mjs"
import { compileTerminalCriteria } from "./terminal-evidence.mjs"
import { studyFeedback, sourceIdFeedback, literalFeedback, verifyHopFeedback } from "./evidence-feedback.mjs"
import { evidenceExampleKey } from "../../src/hswm/effect-runtime/dist/semantic-context-evidence-example.js"

const sha = b => createHash("sha256").update(b).digest("hex")
const program = readFileSync(new URL("./terminal-criteria.v1.jsonld",import.meta.url))
const rules = compileTerminalCriteria(JSON.parse(program), cases, definitions)
const nodes = definitions.map(n=>({...n,edges:n.next.map((next,i)=>({id:i?"right":"left",next,resource:next}))}))
const item = cases[0]
function instance(c,ids,action) {
  const frames = ids.map(id=>{
    const source=nodes.find(n=>n.id===id).source
    return {roles:[{role:"evidence",key:evidenceExampleKey("source:"+id),contentSha256:sha(source),contentUtf8:source}]}
  })
  return {selection:{policyKey:evidenceExampleKey("policy:"+ids.at(-1))},assembly:{payload:{frames}},trace:{prediction:JSON.stringify(action)}}
}
const grade = (profile,c,ids,action) => studyFeedback(profile,rules.get(c.id),sha(program),c,nodes,instance(c,ids,action))
const weak = {action:"ANSWER",answer:"cyan",citations:item.route.map((sourceId,i)=>({sourceId,quote:["Luma","port","marker"][i]}))}

test("all three real source IDs can omit all three deciding premises",()=>{
  assert.equal(grade(sourceIdFeedback,item,item.route,weak).reward,1)
  const observed=grade(literalFeedback,item,item.route,weak)
  const evidence=JSON.parse(observed.observed)
  assert.equal(observed.reward,0)
  assert.equal(evidence.reason,"INCOMPLETE_LITERAL_CHAIN")
  assert.deepEqual(evidence.missingFactIds,rules.get(item.id).facts.map(f=>f["@id"]))
  assert.equal(evidence.criterionSha256,sha(program))
  const complete={...weak,citations:rules.get(item.id).facts.map(f=>({sourceId:f.sourceId,quote:f.fragment}))}
  assert.equal(grade(literalFeedback,item,item.route,complete).reward,1)
})
test("grades follow immediately and abstention against the source actually shown",()=>{
  const missing=cases.find(c=>c.answer===null), abstain={action:"ABSTAIN",reason:"not in catalogue"}
  assert.equal(grade(literalFeedback,item,["root"],{action:"FOLLOW",edgeId:"left"}).reward,1)
  assert.equal(grade(literalFeedback,item,["root"],{action:"FOLLOW",edgeId:"right"}).reward,0)
  assert.equal(grade(literalFeedback,missing,["root"],abstain).reward,1)
  assert.equal(grade(literalFeedback,missing,["iven"],abstain).reward,0)
  assert.equal(grade(literalFeedback,item,["root"],abstain).reward,0)
  const unbound=grade(literalFeedback,item,["root"],weak)
  assert.equal(unbound.reward,0);assert.equal(JSON.parse(unbound.observed).reason,"CITATION_UNBOUND")
})
test("rejects a changed source revision or a disagreement with the recorded visit set",()=>{
  const run=instance(item,item.route,weak)
  assert.throws(()=>studyFeedback(literalFeedback,rules.get(item.id),sha(program),item,nodes,run,[]))
  run.assembly.payload.frames[0].roles[0].contentSha256="0".repeat(64)
  assert.throws(()=>studyFeedback(literalFeedback,rules.get(item.id),sha(program),item,nodes,run))
})

test("refuses a different reward or trace at native feedback admission",()=>{
  const expected=grade(literalFeedback,item,item.route,weak)
  const trace={sha256:"a".repeat(64)},selection={policyKey:evidenceExampleKey("policy:sola")}
  const assessment={...expected,observed:"runtime observation reference"},actionOutcome={external:expected,trace}
  const learned={reward:0,observed:assessment.observed,source:assessment.source,policyKey:selection.policyKey,traceContent:trace}
  verifyHopFeedback(expected,assessment,actionOutcome,learned,trace,selection)
  assert.throws(()=>verifyHopFeedback(expected,assessment,actionOutcome,{...learned,reward:1},trace,selection))
  assert.throws(()=>verifyHopFeedback(expected,assessment,{...actionOutcome,trace:{sha256:"f".repeat(64)}},learned,trace,selection))
})
