import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { chooseActivation } from "../../src/hswm/effect-runtime/dist/semantic-context-activation-domain.js"
import { selectContextActivation } from "../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js"
import { listRuleActivationUses, readRuleActivationRevision } from "../../src/hswm/effect-runtime/dist/semantic-context-history-runtime.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/dist/semantic-context-runtime.js"
import { applyRule, decision, initialize, inStore, lineage, names, original, policyKey, probe, schema, spec, take } from "./fixture.mjs"

const [phase, output, branch] = process.argv.slice(2)
if (!output || !["run","warm","change","audit","read"].includes(phase)) throw Error("node study.mjs run NEW_OUTPUT_DIRECTORY")
const root = resolve(output)
const file = fileURLToPath(import.meta.url)
const store = name => join(root,name)
const load = path => JSON.parse(readFileSync(join(root,path),"utf8"))
const save = (path,value) => writeFileSync(join(root,path),JSON.stringify(value,null,2)+"\n",{flag:"wx",mode:0o600})
const child = (op,name) => execFileSync(process.execPath,[file,op,root,...(name?[name]:[])],{stdio:"inherit"})
const tolerance = (value, target) => assert.ok(Math.abs(value-target)<1e-10,`${value} != ${target}`)

function simulate(rt) { return Effect.gen(function* () {
  const rows=[]
  if(phase==="warm") {
    yield* initialize(rt)
    for(const context of ["modern","archive"]) for(let i=0;i<3;i++) {
      const event=JSON.stringify({contextId:context,case:"warm-"+i,record:{legacy:"kept",current:"kept"}})
      rows.push(yield* applyRule(rt,event,rows.length,true,true))
    }
    assert.deepEqual(rows.map(r=>r.selected),["legacy","current","legacy","legacy","current","legacy"])
  } else if(phase==="change") {
    let revision=6
    for(let i=0;i<2;i++) {
      const event=JSON.stringify({contextId:"modern",case:"correction-"+i,record:{current:"kept"}})
      const row=yield* applyRule(rt,event,revision,branch==="learned")
      assert.equal(row.selected,"legacy")
      assert.equal(row.reward,0)
      rows.push(row)
      revision=row.nextRevision
    }
  } else {
    const revision=branch==="learned"?8:6
    for(const context of ["modern","archive"]) rows.push(yield* applyRule(rt,probe(context),revision,false))
    rows.push(yield* applyRule(rt,probe("modern"),revision,true,false,null))
  }
  return rows
})}

const collection = rows => rows.map(row=>({"@id":"urn:sha256:"+row.outcome.sha256}))
function inspect(rt) { return Effect.gen(function* () {
  const snap=yield* rt.snapshot
  const sourceAtoms=snap.canonical.atoms.filter(a=>a.kind!=="semantic_context_policy")
  const policies=snap.canonical.atoms.filter(a=>a.key.atomUid==="policy:rules").sort((a,b)=>a.key.revisionId-b.key.revisionId)
  const max=branch==="learned"?8:6
  assert.deepEqual(policies.map(a=>a.key.revisionId),Array.from({length:max+1},(_,i)=>i))
  const uses=[...load("warm.json"),...load(branch+"-change.json"),...load(branch+"-audit.json")]
  const nodes=new Map()
  let terms
  const add=node=>{
    const id=node["@id"]
    if(nodes.has(id)) assert.deepEqual(nodes.get(id),node)
    nodes.set(id,node)
  }
  let modernPlan
  for(const ctx of ["archive","modern"]) {
    const event=probe(ctx), plan=yield* prepareSemanticContext(rt,spec(event))
    if(ctx==="modern") modernPlan=plan
    for(const atom of policies) for(const name of names) {
      const rev=atom.key.revisionId
      const graph=yield* readRuleActivationRevision(rt,store(branch),plan,decision(event,rev),"rule:"+name)
      terms=graph["@context"]; graph["@graph"].forEach(add)
      const rule=graph["@graph"].find(n=>n["@type"]==="RuleRevision")
      assert.equal(JSON.parse(rule.text).semanticText,original(name))
      assert.deepEqual(rule.role.map(r=>r.name),["subject","context","evidence","exception"])
      const weight=graph["@graph"].find(n=>n["@type"]==="ContextualWeight")
      assert.equal(weight.candidate,name)
      if(rev>=6) {
        const expected=name==="current"?0.5 : (ctx==="archive"?2/3:2/(3+rev-6))
        tolerance(weight.mean,expected)
      }
    }
  }
  for(const row of uses) {
    const body=JSON.parse(Buffer.from(yield* rt.readContent(row.outcome)))
    if(row.status==="UPDATED") {
      assert.equal(body.traceContent.sha256,row.trace.sha256)
      assert.equal(body.reward,row.reward)
      const feedback=nodes.get("urn:sha256:"+row.outcome.sha256)
      assert.equal(feedback.observed,"kept")
      const execution=nodes.get(feedback.execution[0]["@id"])
      assert.equal(execution.event,row.event)
      assert.equal(execution.prediction,row.prediction)
      assert.equal(execution.reward,row.reward)
    } else {
      const graph=yield* readRuleActivationRevision(rt,store(branch),modernPlan,decision(probe("modern"),row.revision),"rule:legacy",row.outcome)
      graph["@graph"].forEach(add)
      assert.equal(body.status,row.status)
      assert.equal(body.traceContent.sha256,row.trace.sha256)
      assert.equal(row.parent,row.successor)
    }
  }
  // Cold store enumeration with only the policy identity. The caller log is the independent oracle.
  const discoveredTraces=[], discoveredOutcomes=[]
  for(const atom of policies) {
    let after
    do {
      const page=yield* listRuleActivationUses(rt,store(branch),atom.key,after)
      for(const record of page.records) {
        if(record.status==="PREDICTION_ONLY") discoveredTraces.push(record.traceContent.sha256)
        else discoveredOutcomes.push(record.usageContent?.sha256 ?? record.feedbackSha256)
      }
      assert.ok(!page.nextAfter || !after || page.nextAfter>after)
      after=page.nextAfter
    } while(after)
  }
  assert.deepEqual(discoveredTraces.sort(),uses.map(u=>u.trace.sha256).sort())
  assert.deepEqual(discoveredOutcomes.sort(),uses.map(u=>u.outcome.sha256).sort())
  const scopeSpec={...spec(probe("modern")),maximumContextBytes:32768}
  const different=yield* prepareSemanticContext(rt,scopeSpec)
  const other=yield* readRuleActivationRevision(rt,store(branch),different,decision(probe("modern"),6),"rule:legacy")
  assert.equal(other["@graph"].find(n=>n["@type"]==="HistoryView").scopeStatus,"DIFFERENT_SCOPE")
  assert.ok(!other["@graph"].some(n=>n["@type"]==="ContextualWeight"))
  if(branch==="learned") {
    // The production reader still refuses stale revisions for real execution.
    assert.equal((yield* Effect.either(selectContextActivation(rt,modernPlan,decision(probe("modern"),6))))._tag,"Left")
    const historical=yield* Effect.forEach([policies[6],policies[8]],a=>rt.readContent(a.content).pipe(Effect.map(b=>JSON.parse(Buffer.from(b)))))
    const [before,after]=historical
    assert.deepEqual(before.arms[1],after.arms[1])
    assert.deepEqual(before.arms[0].b,after.arms[0].b)
    assert.deepEqual(after.arms[0].a,[[before.arms[0].a[0][0]+2,0],[0,before.arms[0].a[1][1]]])
    const pick=p=>take(chooseActivation(modernPlan,p,decision(probe("modern"),8).features,"EXPLOIT")).candidateId
    const choices=[pick(before),pick(after),pick({...after,arms:[before.arms[0],after.arms[1]]}),
      pick({...before,arms:[after.arms[0],before.arms[1]]})]
    assert.deepEqual(choices,["legacy","current","legacy","current"])
    const revisionRef = rev => ({"@id":[...nodes.values()].find(n=>n["@type"]==="PolicyRevision" && n.revision===rev)["@id"]})
    add({"@id":"urn:hswm:rule-forgetting-study:arm-intervention","@type":"InterventionTest",
      context:"modern", candidate:"legacy", before:revisionRef(6), after:revisionRef(8), beforeChoice:choices[0], afterChoice:choices[1],
      restoredChoice:choices[2], transplantedChoice:choices[3], scope:"READ_ONLY_POLICY_COPIES"})
    const unrelated=load(branch+"-audit.json")[0].outcome
    assert.equal((yield* Effect.either(readRuleActivationRevision(rt,store(branch),modernPlan,decision(probe("modern"),6),"rule:legacy",unrelated)))._tag,"Left")
  }
  assert.deepEqual((yield* rt.snapshot).journalHead,snap.journalHead)
  const tip=nodes.get("urn:sha256:"+uses.at(-1).outcome.sha256).policy
  const question={"@id":"urn:hswm:rule-forgetting-study:contextual-weakening"}
  add({...question,"@type":"ResearchQuestion",text:"Can outcome-bound weakening change rule selection in one context while the rule and every policy revision remain readable?",
    "prov:wasDerivedFrom":{"@id":"https://github.com/gj3447/HSWM/blob/8b079c5cce6385e43430b890f82586f406da2c95/_research/contextual_rule_forgetting_v1/README.md"}})
  add({"@id":"urn:hswm:rule-forgetting-study:"+branch,"@type":"StudyBranch",tip,tests:question,use:collection(uses)})
  return {graph:{"@context":terms,"@graph":[...nodes.values()]},sources:sourceAtoms,tip:max,uses:uses.length}
})}

if(phase==="run") {
  mkdirSync(root,{mode:0o700})
  mkdirSync(store("warm"),{mode:0o700})
  child("warm")
  for(const arm of ["learned","frozen"]) {
    // The native journal verifies slot/object inode identity inside each copy.
    execFileSync("cp",["-a","--reflink=auto","--",store("warm"),store(arm)])
    for(const op of ["change","audit","read"]) child(op,arm)
  }
  const learned=load("learned-result.json"),frozen=load("frozen-result.json")
  assert.deepEqual(learned.sources,frozen.sources)
  assert.deepEqual(load("learned-change.json").map(r=>[r.event,r.selected,r.prediction,r.reward]),
                   load("frozen-change.json").map(r=>[r.event,r.selected,r.prediction,r.reward]))
  assert.deepEqual(load("learned-audit.json").slice(0,2).map(r=>r.reward),[1,1])
  assert.deepEqual(load("frozen-audit.json").slice(0,2).map(r=>r.reward),[0,1])
  console.log(JSON.stringify({learned:learned.tip,frozen:frozen.tip,sourceAtoms:learned.sources.length,
    assessedUsesPerBranch:learned.uses,scope:"isolated native owner; deterministic parser"}))
} else if(phase==="read") {
  const result=await inStore(store(branch),false,inspect)
  save(branch+"-history.jsonld",result.graph)
  save(branch+"-result.json",{tip:result.tip,sources:result.sources,uses:result.uses})
  // Normal stdin entry in another OS process: historical inspection must agree with the native service.
  const cli=fileURLToPath(new URL("../../src/hswm/effect-runtime/bin/hswm-activation",import.meta.url))
  const base={contract:"hswm-context-activation-cli/v1",durableRoot:store(branch),journalLineageId:lineage,schema,spec:spec(probe("modern"))}
  const call=req=>JSON.parse(execFileSync(cli,{input:JSON.stringify(req),timeout:60000}))
  const prepared=call({...base,action:"prepare"})
  const out=call({...base,action:"history-graph",expectedPlanSha256:prepared.planSha256,decision:decision(probe("modern"),6),relationUid:"rule:legacy"})
  for(const n of out["@graph"]) assert.deepEqual(n,result.graph["@graph"].find(row=>row["@id"]===n["@id"]))
  const firstPage=call({contract:base.contract,durableRoot:base.durableRoot,journalLineageId:lineage,schema,action:"history-uses",policyKey:policyKey(6)})
  assert.equal(firstPage.policyKey.revisionId,6)
  assert.equal(firstPage.scanned,32)
  assert.match(firstPage.nextAfter,/^[0-9a-f]{64}$/)
} else {
  const name=phase==="warm"?"warm":branch
  const rows=await inStore(store(name),phase==="warm" || (phase==="change" && branch==="learned"),simulate)
  save(phase==="warm"?"warm.json":branch+"-"+phase+".json",rows)
}
