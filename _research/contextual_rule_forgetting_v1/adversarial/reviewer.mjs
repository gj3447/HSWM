/** Stress the frozen, read-only rule review API with zero rule effect at fixed service state. */
import assert from "node:assert/strict"
import {execFileSync} from "node:child_process"
import {mkdirSync,writeFileSync} from "node:fs"
import {join,resolve} from "node:path"
import {Effect} from "../../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import {contextHash} from "../../../src/hswm/effect-runtime/dist/semantic-context-domain.js"
import {prepareSemanticContext} from "../../../src/hswm/effect-runtime/dist/semantic-context-runtime.js"
import {executeMatchedActivations} from "../../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js"
import {readRuleReviewGraph} from "../../../src/hswm/effect-runtime/dist/semantic-context-rule-review.js"
import {decision,initialize,inStore,policyKey,spec} from "../fixture.mjs"

// Keep a new checkout from silently attributing a changed implementation to this frozen audit.
const targetRevision = "d9f7ae1eb6697fe3347959bdfc8ceff6d2f77341"
execFileSync("git", ["diff", "--quiet", targetRevision, "--", "src/hswm/effect-runtime/src",
  "src/hswm/effect-runtime/package-lock.json", "_research/contextual_rule_forgetting_v1/fixture.mjs"],
  {cwd:resolve(import.meta.dirname,"../../..")})

if(process.argv.length!==3) throw Error("node reviewer.mjs NEW_DIRECTORY")
const out=resolve(process.argv[2]), root=join(out,"store")
mkdirSync(out,{mode:0o700})
mkdirSync(root,{mode:0o700})
const years=Array.from({length:16},(_,i)=>2000+i)
const gold=JSON.parse(execFileSync("python3",[join(import.meta.dirname,"oracle.py"),...years.map(String)]))
const cell={base_url:"https://fixture.invalid/v1",model:"LOCAL_ORDER_PLACEBO",max_tokens:64}
const evaluator="python:datetime.date"
const cases=years.map(year=>({event:JSON.stringify({contextId:"modern",year}),group:"year-"+year,protected:false}))
const scope=event=>({...spec(event),candidates:[
  {id:"include",summary:"base plus override",relationUids:["rule:current","rule:legacy"]},
  {id:"exclude",summary:"same base only",relationUids:["rule:current"]}]})
const bytes=x=>Buffer.from(JSON.stringify(x))
const asNode=(g,k)=>g["@graph"].find(n=>n["@type"]===k)
const result=await inStore(root,true,rt=>Effect.gen(function*(){
  yield* initialize(rt,scope(cases[0].event))
  const plan=yield* prepareSemanticContext(rt,scope(cases[0].event))
  const proto={policyKey:policyKey(0),priorPolicyKey:null,ruleUid:"rule:legacy",contextId:"modern",
    backendSha256:contextHash(cell),evaluator,minimumEffect:0.05,cases}
  const review=(protocol,receipts)=>readRuleReviewGraph(rt,root,plan,{protocol,receipts})
  const protectedCases=cases.map((c,i)=>({...c,protected:i===0}))
  const groupedCases=cases.map(c=>({...c,group:"one-stream"}))
  const registered={}
  for(const [id,roster] of Object.entries({ordinary:cases,protected:protectedCases,grouped:groupedCases})) {
    const g=yield* review({...proto,cases:roster},[])
    registered[id]=asNode(g,"RuleReviewProtocol")["@id"]
  }
  const head=(yield* rt.snapshot).journalHead
  const decisions=[], runs={}
  for(const env of ["stable","first-wins","second-wins","protected"]) {
    const receipts=[], trials=[]
    for(const [idx,c] of cases.entries()) {
      const onePlan=yield* prepareSemanticContext(rt,scope(c.event)), {year}=JSON.parse(c.event)
      const predictions={}
      for (const mode of ["complement","repeat"]) {
        let slot=0
        const http={postJson:wire=>Effect.sync(()=>{
          const packet=JSON.parse(JSON.parse(Buffer.from(wire.body)).messages[0].content.split("\n")[1])
          assert.equal(packet.event,c.event)
          const frames=packet.frames.map(f=>JSON.parse(f.roles.find(x=>x.role==="evidence").contentUtf8).readField)
          assert.ok(["current","current,legacy"].includes(frames.join(",")))
          const bit=Number(new Date(Date.UTC(year,1,29)).getUTCMonth()===1)
          // Only the protected-case control deliberately depends on the optional frame.
          const inverted=env==="protected" ? ((frames.length===2)===(idx===0))
            : (env==="first-wins" && slot===1) || (env==="second-wins" && slot===0)
          slot++
          return bytes({choices:[{message:{content:JSON.stringify({prediction:String(inverted?1-bit:bit),uncertainty:"fixture"})}}]})
        })}
        const ab=yield* executeMatchedActivations(rt,onePlan,decision(c.event,0,"EXPLORE"),mode,cell,http)
        predictions[mode]=[ab.first,ab.second].map(x=>({arm:x.selection.candidateId,bit:x.trace.prediction,trace:x.trace.traceContent.sha256}))
        if(mode==="complement"){
          const measurement=yield* rt.stageContent("application/vnd.hswm.matched-binary-observation-v1+json",bytes({
            contract:"hswm-matched-binary-observation/v1",planSha256:onePlan.planSha256,eventSha256:contextHash(c.event),evaluator,output:gold[year]}))
          receipts.push({mode,first:ab.first.trace.traceContent,second:ab.second.trace.traceContent,observation:measurement})
        }
      }
      trials.push({year,expected:gold[year],...predictions})
    }
    runs[env]=trials
    const variants=[["ordinary",cases,receipts]]
    if(env==="first-wins") variants.push(["missing",cases,receipts.slice(1)],["grouped",groupedCases,receipts])
    if(env==="protected") variants.push(["protected",protectedCases,receipts])
    for(const [variant,roster,pairs] of variants) {
      const g=yield* review({...proto,cases:roster},pairs)
      const node=asNode(g,"RuleReview"), protocol=asNode(g,"RuleReviewProtocol")["@id"]
      assert.equal(protocol,registered[variant==="missing"?"ordinary":variant])
      decisions.push({env,variant,id:node["@id"],protocol,decision:node.decision,reason:node.reason,delta:node.delta,
        lower:node.lower,upper:node.upper,completePairs:node.completePairs,missingPairs:node.missingPairs,groups:node.groups})
    }
  }
  assert.deepEqual((yield* rt.snapshot).journalHead,head)
  return {target:targetRevision,protocol:"d5c118a31f7b9c1965508507c1445568847a3c2a",registered,runs,decisions,canonicalWritesDuringReviews:0}
}))
writeFileSync(join(out,"reviewer.json"),JSON.stringify(result)+"\n",{flag:"wx"})
console.log(result.decisions.map(x=>[x.env,x.variant,x.delta,x.decision,x.reason]))
