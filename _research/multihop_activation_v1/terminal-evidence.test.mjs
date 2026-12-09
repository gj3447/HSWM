import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import test from "node:test"
import { cases, definitions } from "./evidence-corpus.mjs"
import { bindTerminalSources, compileTerminalCriteria, gradeTerminal, openTerminalCriteria,
  pairTerminalScores, terminalProfile } from "./terminal-evidence.mjs"

const sha = v => createHash("sha256").update(v).digest("hex")
const jsonld = readFileSync(new URL("./terminal-criteria.v1.jsonld", import.meta.url),"utf8")
const graph = JSON.parse(jsonld), rules = compileTerminalCriteria(graph,cases,definitions)
const corpus = new Map(definitions.map(n => [n.id,n.source]))
const key = id => ({atomUid:"source:"+id, schemaVersion:"evidence-example", lineageId:"example", revisionId:0})
function view(ids) {
  const visited = ids.map(sourceId=>({sourceId,key:key(sourceId),sha256:sha(corpus.get(sourceId))}))
  const frames = visited.map(v=>({roles:[{role:"evidence",key:v.key,contentSha256:v.sha256,contentUtf8:corpus.get(v.sourceId)}]}))
  return {visited,frames}
}
const c = cases.find(row=>row.id==="test-luma-signal")
const {frames,visited} = view(c.route)
const presented = bindTerminalSources(frames,visited,corpus,key)
const citations = [
  {sourceId:"root",quote:"Luma was made by Iven"}, {sourceId:"iven",quote:"Mira port for signals"},
  {sourceId:"mira",quote:"marker color is amber"},
]
const answer = (quotes, value="amber") => gradeTerminal(rules.get(c.id),"ANSWERED",value,
  {action:"ANSWER",answer:value,citations:quotes},presented)

test("correct answer, exact quote, and complete case-specific premises are independently observable",()=>{
  const full=answer(citations), leaf=answer(citations.slice(-1))
  assert.ok(full.scalarCorrect && full.qualifiedCorrect)
  assert.ok(leaf.scalarCorrect && !leaf.qualifiedCorrect)
  assert.equal(leaf.missingFactIds.length,2)
  const other=answer([{sourceId:"root",quote:"Neri was made by Varo"},...citations.slice(1)])
  assert.equal(other.reason,"INCOMPLETE_LITERAL_CHAIN")
  assert.equal(other.missingFactIds.length,1)
  assert.equal(answer(citations,"silver").reason,"WRONG_ANSWER")
  assert.throws(()=>answer([{sourceId:"tavi",quote:"silver"}]),/presented/)
  assert.throws(()=>answer([{sourceId:"mira",quote:"violet"}]),/presented/)
})

test("abstention is paired with the observed corpus boundary and held outcomes remain failures",()=>{
  const action={action:"ABSTAIN",reason:"Maker is unlisted."}
  assert.equal(gradeTerminal(rules.get("test-missing"),"ABSTAINED",null,action,presented).reason,"APPROPRIATE_ABSTENTION")
  assert.equal(gradeTerminal(rules.get("test-missing"),"ABSTAINED",null,action,new Map()).reason,"BOUNDARY_NOT_OBSERVED")
  assert.equal(gradeTerminal(rules.get(c.id),"ABSTAINED",null,action,presented).reason,"UNNECESSARY_ABSTENTION")
  assert.equal(gradeTerminal(rules.get(c.id),"HOP_BUDGET",null,null,new Map()).qualifiedCorrect,false)
})

test("binds criterion bytes, code version, required origins and the actual terminal role read set",()=>{
  const snap={profile:terminalProfile,jsonld,sha256:sha(jsonld),evaluatorSha256:sha("test scorer")}
  assert.equal(openTerminalCriteria(snap,cases,definitions,snap.evaluatorSha256).size,5)
  assert.equal(openTerminalCriteria(undefined,cases,definitions,snap.evaluatorSha256),null)
  assert.throws(()=>openTerminalCriteria({...snap,jsonld:jsonld+" "},cases,definitions,snap.evaluatorSha256))
  assert.throws(()=>openTerminalCriteria(snap,cases,definitions,sha("new scorer")))
  const incomplete=structuredClone(graph)
  incomplete["@graph"].find(n=>n.caseId===c.id).requires.pop()
  assert.throws(()=>compileTerminalCriteria(incomplete,cases,definitions),/incomplete required source chain/)
  assert.throws(()=>bindTerminalSources(frames.slice(1),visited,corpus,key),/absent/)
  const changed=structuredClone(frames)
  changed[0].roles[0].key.revisionId++
  assert.throws(()=>bindTerminalSources(changed,visited,corpus,key))
  const wrongSource=structuredClone(frames)
  wrongSource[1].roles[0].contentUtf8=corpus.get("varo")
  assert.throws(()=>bindTerminalSources(wrongSource,visited,corpus,key))
})

test("paired comparison excludes training and retains gains and regressions even if both totals tie",()=>{
  const rows=cases.filter(row=>row.split==="test").flatMap(row=>["frozen","trained"].map(arm=>{
    const rule=rules.get(row.id)
    const sourceTexts=new Map(row.route.map(id=>[id,corpus.get(id)]))
    const quotes=rule.facts.map(f=>({sourceId:f.sourceId,quote:f.fragment}))
    const partial=(row.id==="test-luma-signal" && arm==="frozen") || (row.id==="test-neri-cargo" && arm==="trained")
    const action=row.answer===null ? {action:"ABSTAIN",reason:"Unlisted maker"} :
      {action:"ANSWER",answer:row.answer,citations:partial?quotes.slice(-1):quotes}
    return {caseId:row.id,arm,mode:"AUDIT",score:gradeTerminal(rule,
      row.answer===null?"ABSTAINED":"ANSWERED",row.answer,action,sourceTexts)}
  }))
  const report=pairTerminalScores(cases,[...rows,{caseId:"train-luma-cargo",arm:"trained",mode:"TRAIN",score:answer(citations)}])
  assert.deepEqual(report.scalar,{frozen:3,trained:3,gained:[],lost:[]})
  assert.deepEqual(report.qualified,{frozen:2,trained:2,gained:["test-luma-signal"],lost:["test-neri-cargo"]})
  assert.throws(()=>pairTerminalScores(cases,[rows[1],...rows.slice(1)]))
})
