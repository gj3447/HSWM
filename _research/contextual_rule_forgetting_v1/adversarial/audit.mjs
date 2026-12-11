/** Bounded local falsification test of the published native policy, not a new learning rule. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { Effect } from "../../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { contextHash } from "../../../src/hswm/effect-runtime/dist/semantic-context-domain.js"
import { prepareSemanticContext } from "../../../src/hswm/effect-runtime/dist/semantic-context-runtime.js"
import { executeActivationLoop } from "../../../src/hswm/effect-runtime/dist/semantic-context-loop-runtime.js"
import { executeMatchedActivations, prepareMatchedActivationLearning, selectContextActivation,
  readActivationPolicy } from "../../../src/hswm/effect-runtime/dist/semantic-context-activation-runtime.js"
import { applyRule, decision, initialize, inStore, original, policyKey, spec, target } from "../fixture.mjs"

// Keep a new checkout from silently attributing a changed implementation to this frozen audit.
const targetRevision = "90ba3f110155994dc71cce6ba449999aa4e40c77"
execFileSync("git", ["diff", "--quiet", targetRevision, "--", "src/hswm/effect-runtime/src",
  "src/hswm/effect-runtime/package-lock.json", "_research/contextual_rule_forgetting_v1/fixture.mjs"],
  {cwd:resolve(import.meta.dirname,"../../..")})

if (process.argv.length !== 3) throw Error("node audit.mjs NEW_DIRECTORY")
const root = resolve(process.argv[2])
mkdirSync(root,{mode:0o700})
const native = (name,write,fn) => inStore(join(root,name),write,fn)
const fork = (from,to) => execFileSync("cp",["-a","--reflink=auto","--",join(root,from),join(root,to)])
const bytes = value => Buffer.from(JSON.stringify(value))
const trainYears = [1900,2100,2000,2400]
const holdYears = [1700,1800,1600,2800]
const rareYears = [100,200,300,500,600,700,900,1000,1100,1300,1400,1500,2500,2600,2700,3200]
assert.equal(new Set([...trainYears,...holdYears,...rareYears]).size,24)
const gold = JSON.parse(execFileSync("python3",[join(import.meta.dirname,"oracle.py"),...[
  ...trainYears,...holdYears,...rareYears].map(String)],{encoding:"utf8"}))
const verdict = (year) => String(Number(new Date(Date.UTC(year,1,29)).getUTCMonth() === 1))
const flip = bit => bit === "1" ? "0" : "1"
const cell = {base_url:"https://fixture.invalid/v1",model:"LOCAL_CALENDAR_READER",max_tokens:64}
const calendar = year => JSON.stringify({case:"is-feb-29-valid",contextId:"modern",year})

function transport(evaluateField) {
  let slot=0
  return {postJson:wire=>Effect.sync(()=>{
    const prompt=JSON.parse(Buffer.from(wire.body)).messages[0].content
    const payload=JSON.parse(prompt.split("\n")[1])
    assert.equal(payload.frames.length,1)
    const frame=payload.frames[0], field=JSON.parse(frame.roles.find(r=>r.role==="evidence").contentUtf8).readField
    assert.equal(frame.relation.semantic.semanticText,original(field))
    const prediction=evaluateField(JSON.parse(payload.event),field,slot++)
    return bytes({choices:[{message:{content:JSON.stringify({prediction,uncertainty:"deterministic"})}}]})
  })}
}

function calendarReader(world) {
  return transport(({year},field,slot)=>{
    const bit=verdict(year)
    // Placebo uses the same function for both candidates; only call position varies.
    if (world==="order" || world==="order-inverted") return (slot===0)===(world==="order") ? bit : flip(bit)
    if (world==="stable-placebo") return bit
    let baseline
    switch(world) {
      case "correct": baseline=bit; break
      case "inverted": baseline=flip(bit); break
      case "neutral": baseline=year%100===0?"0":bit; break
      case "julian": baseline=String(Number(year%4===0)); break
      default: throw Error("unknown environment")
    }
    return field==="legacy" && year%100===0 ? "0" : baseline
  })
}

function selectedTrain(rt, world) { return Effect.gen(function* () {
  const rewards=[], trace=[], sequence=[]
  for (const [index,year] of trainYears.entries()) {
    const event=calendar(year), plan=yield* prepareSemanticContext(rt,spec(event))
    const run=yield* executeActivationLoop(rt,plan,{mode:"TRAIN",target:target(index+1),
      decision:decision(event,index),cell,presentation:"execution_tail"},{
      http:calendarReader(world),evaluate:execution=>Effect.succeed({
        reward:Number(execution.trace.prediction===gold[year]),observed:gold[year],source:"python:datetime.date",continue:true
      }),admit:proposal=>rt.submit(proposal.candidate)
    })
    assert.equal(run.status,"UPDATED")
    assert.equal(run.execution.selection.candidateId,"legacy")
    assert.equal(run.readback.atom.key.revisionId,index+1)
    rewards.push(run.assessment.reward); sequence.push(run.execution.trace.prediction)
    trace.push(run.execution.trace.traceContent.sha256)
  }
  const event=calendar(holdYears[0]), plan=yield* prepareSemanticContext(rt,spec(event))
  const current=yield* readActivationPolicy(rt,plan,policyKey(4))
  const choice=yield* selectContextActivation(rt,plan,decision(event,4))
  return {rewards,sequence,trace,statisticsHash:contextHash(current.policy.arms),
    mean:choice.scores.find(x=>x.candidateId==="legacy").mean,chosen:choice.candidateId}
})}

function paired(rt, rev, event, http, expected, mode="complement", train=false, propose=false) {
  return Effect.gen(function* () {
    const plan=yield* prepareSemanticContext(rt,spec(event))
    const run=yield* executeMatchedActivations(rt,plan,decision(event,rev,"EXPLORE"),mode,cell,http)
    const trials=[run.first,run.second].map(x=>({
      arm:x.selection.candidateId, value:x.trace.prediction, score:Number(x.trace.prediction===expected),
      trace:x.trace.traceContent.sha256, parent:x.selection.policyContent.sha256,
    }))
    assert.equal(trials[0].parent,trials[1].parent)
    assert.notEqual(trials[0].trace,trials[1].trace)
    assert.equal(trials[0].arm===trials[1].arm,mode==="repeat")
    let proposed=null
    if (propose || train) {
      const observation=yield* rt.stageContent("application/vnd.hswm.matched-binary-observation-v1+json",
        bytes({contract:"hswm-matched-binary-observation/v1",planSha256:plan.planSha256,eventSha256:contextHash(event),
          output:expected,evaluator:"fixture:declared-label"}))
      const feedback={mode,first:run.first.trace.traceContent,second:run.second.trace.traceContent,observation}
      const proposal=yield* prepareMatchedActivationLearning(rt,plan,feedback,target(rev+1))
      proposed=proposal.observations.map(x=>x.reward)
      assert.deepEqual(proposed,trials.map(t=>t.score))
      if(train) {
        yield* rt.submit(proposal.candidate)
        const next=yield* prepareSemanticContext(rt,spec(event))
        const opened=yield* readActivationPolicy(rt,next,policyKey(rev+1))
        assert.equal(contextHash(opened.policy),contextHash(proposal.policy))
      }
    }
    return {expected,trials,proposed}
  })
}

function auditYears(rt, world, years, rev, mode="complement", flipGrade=false, propose=false) {
  return Effect.gen(function* () {
    const initial=(yield* rt.snapshot).journalHead
    const pairs=[]
    for(const year of years) {
      const expected=flipGrade?flip(gold[year]):gold[year]
      pairs.push({year,...yield* paired(rt,rev,calendar(year),calendarReader(world),expected,mode,false,propose)})
    }
    assert.deepEqual((yield* rt.snapshot).journalHead,initial)
    return pairs
  })
}

const event = (contextId,id,record) => JSON.stringify({contextId,case:id,record})
function seedWeakened(rt) { return Effect.gen(function* () {
  let rev=0
  for(const ctx of ["modern","archive"]) for(let i=0;i<3;i++)
    yield* applyRule(rt,event(ctx,"warm-"+i,{legacy:"1",current:"1"}),rev++,true,true,"1")
  for(let i=0;i<2;i++)
    yield* applyRule(rt,event("modern","weaken-"+i,{current:"1"}),rev++,true,false,"1")
  return rev
})}
function inspect(rt,rev,context) {return Effect.gen(function* () {
  const input=event(context,"read",{}),plan=yield* prepareSemanticContext(rt,spec(input))
  const sel=yield* selectContextActivation(rt,plan,decision(input,rev))
  return {arm:sel.candidateId,means:Object.fromEntries(sel.scores.map(x=>[x.candidateId,x.mean]))}
})}
function labelChallenge(rt,ctx) {return Effect.gen(function* () {
  const before=(yield* rt.snapshot).journalHead
  const wrong=yield* Effect.either(applyRule(rt,event("unregistered","bad",{current:"1"}),8,true,false,"1"))
  assert.equal(wrong._tag,"Left")
  assert.deepEqual((yield* rt.snapshot).journalHead,before)
  const updates=[]
  for(let i=0;i<2;i++) {
    const r=yield* applyRule(rt,event(ctx,"same-modern-"+i,{current:"1"}),8+i,true,false,"1")
    updates.push({arm:r.selected,reward:r.reward,feedback:r.outcome.sha256})
  }
  const held=yield* applyRule(rt,event("archive","held",{legacy:"1"}),10,false,false,"1")
  return {unregistered:wrong.left.code,updates,archive:yield* inspect(rt,10,"archive"),modern:yield* inspect(rt,10,"modern"),
    archiveHeldCorrect:held.reward}
})}
function reversal(rt, schedule) {return Effect.gen(function* () {
  let rev=8, firstLegacy=null
  const rounds=[]
  for(let i=0;i<8;i++) {
    const expected=String(i%2)
    const input=event("modern","reversal-"+i,{legacy:expected,current:(i%4===3)?flip(expected):expected})
    const actions=[]
    if(schedule==="greedy") {
      for(let j=0;j<2;j++) {
        const r=yield* applyRule(rt,input,rev++,true,false,expected)
        actions.push({arm:r.selected,score:r.reward,trace:r.trace.sha256})
      }
    } else {
      const p=yield* paired(rt,rev++,input,transport((x,f)=>x.record[f]),expected,"complement",true)
      actions.push(...p.trials.map(t=>({arm:t.arm,score:t.score,trace:t.trace})))
    }
    const next=yield* inspect(rt,rev,"modern")
    if(firstLegacy===null && next.arm==="legacy") firstLegacy=i+1
    rounds.push({rev,actions,next})
  }
  return {rev,firstLegacy,rounds}
})}
function frozenReversal(rt,rev) {return Effect.gen(function* () {
  const head=(yield* rt.snapshot).journalHead, rows=[]
  for(let i=0;i<8;i++) {
    const expected=String((i+1)%2)
    const input=event("modern","unseen-"+i,{legacy:expected,current:(i%4===1)?flip(expected):expected})
    const r=yield* applyRule(rt,input,rev,false,false,expected)
    rows.push({arm:r.selected,score:r.reward,trace:r.trace.sha256})
  }
  assert.deepEqual((yield* rt.snapshot).journalHead,head)
  return rows
})}

mkdirSync(join(root,"base"),{mode:0o700})
await native("base",true,initialize)
const worlds={}, placebo={}, labels={}, recovery={}
for(const world of ["correct","inverted","neutral"]) {
  fork("base",world)
  const train=await native(world,true,rt=>selectedTrain(rt,world))
  const test=await native(world,false,rt=>auditYears(rt,world,holdYears,4))
  worlds[world]={train,test}
}
for(const world of ["stable-placebo","order","order-inverted"]) for(const mode of ["repeat","complement"]) {
  placebo[world+"/"+mode]=await native("base",false,rt=>auditYears(rt,world,holdYears,0,mode,false,true))
}
const falseLabels=await native("base",false,rt=>auditYears(rt,"correct",holdYears,0,"complement",true,true))
const rare=await native("base",false,rt=>auditYears(rt,"julian",rareYears,0))
fork("base","weakened")
assert.equal(await native("weakened",true,seedWeakened),8)
for(const ctx of ["modern","archive"]) {
  const name="label-"+ctx
  fork("weakened",name)
  labels[ctx]=await native(name,true,rt=>labelChallenge(rt,ctx))
}
for(const schedule of ["greedy","paired"]) {
  fork("weakened",schedule)
  const training=await native(schedule,true,rt=>reversal(rt,schedule))
  recovery[schedule]={training,test:await native(schedule,false,rt=>frozenReversal(rt,training.rev))}
}
const result={target:targetRevision,protocol:"8f12e2d2b907732a6670a4f892854a224857463f",
  node:process.version,trainYears,holdYears,rareYears,worlds,placebo,falseLabels,rare,labels,recovery}
writeFileSync(join(root,"evidence.json"),JSON.stringify(result)+"\n",{flag:"wx"})
console.log("완료",join(root,"evidence.json"))
