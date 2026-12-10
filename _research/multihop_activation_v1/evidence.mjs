#!/usr/bin/env node
/** Bounded query-directed USL/native-W study. Raw evidence stays in a new private root. */
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises"
import { resolve, join, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { isDeepStrictEqual, promisify } from "node:util"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { runArgvProcessMain } from "../../src/hswm/effect-runtime/dist/effect-process-main.js"

import { literalFeedback, sourceIdFeedback, studyFeedback, verifyHopFeedback } from "./evidence-feedback.mjs"
import { cases, definitions } from "./evidence-corpus.mjs"
import { fetchStudyBytes, studyModelRoot } from "./study-transport.mjs"
import { verifiedTerminalAction, gradeTerminal, openTerminalCriteria, pairTerminalScores, terminalProfile } from "./terminal-evidence.mjs"
import { checkPolicyReuse, checkWorker, studyEpisodes } from "./restart-evidence.mjs"

const help = `node _research/multihop_activation_v1/evidence.mjs prepare NEW_PRIVATE_ROOT MODEL_ID USL_CHECKOUT [source_evidence_tail|evidence_action_compact] [source-id/v1|terminal-qualified/v1]
node _research/multihop_activation_v1/evidence.mjs run PRIVATE_ROOT
node _research/multihop_activation_v1/evidence.mjs check PRIVATE_ROOT
node _research/multihop_activation_v1/evidence.mjs inspect-usl USL_CHECKOUT
Internal: audit PRIVATE_ROOT (fresh process, never writes W).
Requires the built HSWM runtime and the selected built USL checkout.
Existing loopback provider only; 24-call cap, 2-hour local scope, no retries.
Two training questions; three held-out questions in frozen and trained arms.
Held-out means new question/route combinations in the same corpus, not unseen documents.
USL context construction is offline; locators are symbolic and are never resolved.
All native journals, actual model wire and original outcomes remain local.
Use the managed runner for prepare/run/check; do not rerun a partial root.
`
const io = f => Effect.tryPromise({ try: f, catch: e => new Error(String(e)) })
const checked = f => Effect.try({try:f,catch:e=>new Error(String(e))})
const need = (ok, message) => ok ? Effect.void : Effect.fail(new Error(message))
const hash = bytes => createHash("sha256").update(bytes).digest("hex")
const read = path => io(() => readFile(path))
const json = path => read(path).pipe(Effect.map(bytes => JSON.parse(bytes)))
const save = (path, value) => io(() => writeFile(path, JSON.stringify(value, null, 2)+"\n", { flag: "wx", mode: 0o600 }))
const unwrap = e => { if (Either.isLeft(e)) throw e.left; return e.right }
const dist = "src/hswm/effect-runtime/dist"
const loadRuntime = () => io(async () => {
  const loaded = await Promise.all(["canonical-atom-v2-durable-runtime", "canonical-atom-v2-content-bound", "semantic-context-evidence-runtime",
    "semantic-context-evidence-example", "semantic-context-activation-runtime", "semantic-context-runtime", "semantic-context-domain", "semantic-context-presentation-domain", "adaptive-executor", "effect-posix-services"].map(n => import(pathToFileURL(resolve(dist, n+".js")).href)))
  return Object.assign({}, ...loaded)
})
const closurePins = async paths => {
  const seen = new Set(), pins = []
  for (let i=0; i<paths.length; i++) {
    const path = resolve(paths[i]); if(seen.has(path)) continue; seen.add(path)
    const bytes = await readFile(path); pins.push({ path, sha256: hash(bytes) })
    for (const m of bytes.toString().matchAll(/(?:from\s*|import\s*|import\(\s*)["'](\.[^"']+\.js)["']/g)) paths.push(join(dirname(path),m[1]))
  }
  return pins.sort((a,b)=>a.path.localeCompare(b.path))
}
const buildCorpus = uslRoot => Effect.gen(function* () {
  const usl = resolve(uslRoot)
  const {compileProgram} = yield* io(()=>import(pathToFileURL(join(usl,"dist/src/language/compiler.js")).href))
  const {agentContext} = yield* io(()=>import(pathToFileURL(join(usl,"dist/src/language/navigation.js")).href))
  const declarations = definitions.map(n=>({tag:"resource",name:n.id,locator:`kg://authored-evidence/${n.id}`}))
  declarations.push({tag:"resource",name:"boundary",locator:"kg://authored-evidence/boundary"})
  declarations.push({tag:"meaning",name:"next",roles:[{name:"from",kind:"kg"},{name:"to",kind:"kg"},{name:"scope",kind:"kg"}],
    description:"A local document link. Resource names identify subjects to consult. It declares navigation, not factual support or access permission."})
  for(const n of definitions) for(const next of n.next) declarations.push({tag:"link",name:`${n.id}_${next}`,meaning:"next",participants:[{role:"from",resource:n.id},{role:"to",resource:next},{role:"scope",resource:"boundary"}]})
  const plan = unwrap(compileProgram({languageVersion:"0.1",namespace:"hswm.evidence.study",declarations}))
  return definitions.map(n=>({id:n.id,ancestors:n.ancestors,source:n.source,
    navigation:unwrap(agentContext(plan,{focus:n.id,routes:[{meaning:"next",enter:"from",exit:"to"}],maxHops:1,maxResources:16,maxLinks:16,maxVisits:128})),
    edges:n.next.map((next,i)=>({id:i===0?"left":"right",link:`${n.id}_${next}`,resource:next,enteredRole:"from",exitedRole:"to",next}))}))
})
const prepare = (root, model, uslRoot, presentation = "source_evidence_tail", feedbackProfile = sourceIdFeedback) => Effect.gen(function* () {
  yield* need(["source_evidence_tail","evidence_action_compact"].includes(presentation),"Unknown evidence presentation")
  yield* need([sourceIdFeedback,literalFeedback].includes(feedbackProfile),"Unknown evidence feedback profile")
  yield* need(model && uslRoot && root.startsWith(resolve(".hswm-local")+"/"), "Explicit existing model, USL checkout and ignored private root required")
  const usl = resolve(uslRoot), nodes=yield* buildCorpus(usl)
  const pins = yield* io(()=>closurePins([join(dist,"semantic-context-evidence-runtime.js"),join(dist,"semantic-context-evidence-example.js"),join(usl,"dist/src/language/compiler.js"),join(usl,"dist/src/language/navigation.js")]))
  for(const module of ["./restart-evidence.mjs","./evidence-feedback.mjs","./study-transport.mjs","./terminal-evidence.mjs","./evidence-corpus.mjs"]){
    const path=fileURLToPath(new URL(module,import.meta.url))
    pins.push({path,sha256:hash(yield* read(path))})
  }
  pins.push({path:resolve("src/hswm/effect-runtime/package-lock.json"),sha256:hash(yield* read("src/hswm/effect-runtime/package-lock.json"))},
    {path:join(usl,"package-lock.json"),sha256:hash(yield* read(join(usl,"package-lock.json")))})
  if (presentation === "evidence_action_compact" && feedbackProfile === sourceIdFeedback) {
    const path = fileURLToPath(new URL("./action-presentation-protocol.md", import.meta.url))
    pins.push({path, sha256:hash(yield* read(path))})
  }
  const criterionBytes=yield* read(new URL("./terminal-criteria.v1.jsonld",import.meta.url))
  const evaluatorSha256=hash(yield* read(new URL("./terminal-evidence.mjs",import.meta.url)))
  const terminalCriteria={profile:terminalProfile,sha256:hash(criterionBytes),evaluatorSha256,
    jsonld:new TextDecoder("utf-8",{fatal:true}).decode(criterionBytes)}
  yield* checked(()=>openTerminalCriteria(terminalCriteria,cases,nodes,evaluatorSha256))
  const createdAt = new Date().toISOString(), expiresAt = new Date(Date.now()+7200000).toISOString()
  yield* io(()=>mkdir(root,{recursive:false,mode:0o700}))
  yield* save(join(root,"plan.json"),{contract:"hswm-evidence-study/v1",root,model,uslRoot:usl,createdAt,expiresAt,transport:studyModelRoot,
    maximumCalls:24,maxTokens:512,maximumHops:3,presentation,feedbackProfile,nodes,cases,pins,terminalCriteria,restartEvidence:"parent-child/v1",runnerSha256:hash(yield* read(new URL(import.meta.url))),
    checkpoint:"NOT_ATTESTED",claim:"AUTHORED_COMPOSITION_HOLDOUT_NOT_NATURAL_TASK_GENERALIZATION",programLearning:false})
  yield* save(join(root,"access.json"),{planSha256:hash(yield* read(join(root,"plan.json"))),approvalBasis:"CURRENT_USER_REQUEST",recipient:"designated gj3447 HSWM maintainer (current task)",
    visibility:"LOCAL_ONLY",purpose:"Bounded question-directed activation and native W integration",expiresAt,revoked:false,
    mappings:[{resource:"urn:hswm:evidence-study",workspace:"selected-hswm-project",representation:root,capability:"ISOLATED_NATIVE_STATE"},
      {resource:"urn:usl:context-sdk",workspace:"selected-usl-checkout",representation:usl,capability:"PINNED_LOCAL_CONTEXT_FUNCTIONS"},
      {resource:"urn:hswm:existing-model",workspace:"existing-loopback",representation:"http://127.0.0.1:18801/v1",capability:"ONE_MODELS_GET_AND_24_TOKENIZE_AND_COMPLETIONS"}],
    revocation:"Set revoked:true; checked before each call. Expired/refused paths never renew or retry automatically."})
  return {status:"PREPARED",maximumCalls:24,expiresAt}
})
const scope = root => Effect.gen(function* () {
  const p=yield* json(join(root,"plan.json")), a=yield* json(join(root,"access.json"))
  yield* need(p.root===root&&p.transport===studyModelRoot&&!a.revoked&&Date.now()<Date.parse(a.expiresAt)&&a.expiresAt===p.expiresAt&&a.planSha256===hash(yield* read(join(root,"plan.json")))&&
    p.runnerSha256===hash(yield* read(new URL(import.meta.url))),"NOT_READY: changed, expired or revoked scope")
  for(const pin of p.pins) yield* need(hash(yield* read(pin.path))===pin.sha256,"NOT_READY: implementation drift; preserve predecessor")
  return p
})
const layer = (r,root,arm) => {
  const bytes=unwrap(r.canonicalAtomV2SchemaContentBytes(r.evidenceExampleSchema)), sha=unwrap(r.decodeCanonicalAtomV2SchemaContent(bytes)).binding.content.sha256
  return r.makeCanonicalAtomV2DurableRuntimeFileLayer(join(root,arm),"evidence-study",bytes,[{authorizationRef:"traversal-example",schemaVersion:r.evidenceExampleSchema.schemaVersion,schemaContentSha256:sha,scopes:["isolated-example"]}])
}
const one = (root,p,r,arm,c,mode) => Effect.gen(function* () {
  const profile = p.feedbackProfile ?? sourceIdFeedback
  const evaluatorSha256 = profile === literalFeedback ? hash(yield* read(new URL("./terminal-evidence.mjs",import.meta.url))) : null
  const rules = evaluatorSha256 ? yield* checked(()=>openTerminalCriteria(p.terminalCriteria,p.cases,p.nodes,evaluatorSha256)) : null
  const row=yield* Effect.gen(function* () {
    const runtime=yield* r.CanonicalAtomV2DurableRuntime, before=(yield* runtime.snapshot).canonical.revision
    const http={postJson:request=>Effect.gen(function* () {
      yield* scope(root)
      const names=yield* io(()=>readdir(root)), number=names.filter(n=>/^wire-\d+-request.json$/.test(n)).length+1
      yield* need(number<=p.maximumCalls,"Call budget exhausted")
      const wire=JSON.parse(new TextDecoder().decode(request.body)); yield* save(join(root,`wire-${number}-request.json`),wire)
      yield* need(request.url===p.transport+"/chat/completions"&&wire.model===p.model,"Request differs from selected endpoint/model")
      const tokenBytes=yield* io(()=>fetchStudyBytes({url:"http://127.0.0.1:18801/tokenize",method:"POST",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({model:wire.model,messages:wire.messages}),
        timeoutMs:10000,maximumResponseBytes:1048576}))
      const tokenized=yield* checked(()=>JSON.parse(tokenBytes))
      yield* save(join(root,`wire-${number}-tokens.json`),tokenized)
      yield* need(Number.isSafeInteger(tokenized.count)&&Number.isSafeInteger(tokenized.max_model_len)&&tokenized.count+wire.max_tokens<=tokenized.max_model_len,"Complete context exceeds model budget; no truncation")
      yield* scope(root)
      const start=performance.now(),response=yield* io(()=>fetchStudyBytes({...request,method:"POST",timeoutMs:30000}))
      yield* save(join(root,`wire-${number}-response.json`),{arm,caseId:c.id,elapsedMs:performance.now()-start,response:JSON.parse(new TextDecoder().decode(response))})
      return response
    }).pipe(Effect.mapError(e=>new r.AdaptiveExecutorError({code:"HTTP_FAILED",detail:String(e)})))}
    const result=yield* r.executeEvidenceTraversal(runtime,{entry:r.evidenceExampleKey("step:root"),question:c.question,mode,maximumHops:p.maximumHops,
      presentation:p.presentation??"source_evidence_tail",
      maximumEvidenceBytes:8192,maximumWireBytes:393216,cell:{base_url:p.transport,model:p.model,max_tokens:p.maxTokens}}, {
      http,admit:proposal=>runtime.submit(proposal.candidate),target:key=>r.evidenceExampleTarget(key.atomUid,key.revisionId+1),
      features:(plan,step)=>Effect.succeed({encoderRevision:r.evidenceExampleConfig.encoderRevision,eventSha256:r.contextHash(plan.spec.event),
        values:[1,Math.min(c.question.length/4096,1),JSON.parse(plan.spec.event).hop/8,step.edges.length/8]}),
      evaluate:execution=>checked(()=>studyFeedback(profile,rules?.get(c.id),p.terminalCriteria?.sha256,c,p.nodes,execution))
    })
    const after=(yield* runtime.snapshot).canonical.revision
    yield* need(mode!=="AUDIT"||before===after,"AUDIT must not modify canonical state")
    return {caseId:c.id,arm,mode,before,after,result,correct:c.answer===null?result.status==="ABSTAINED":result.status==="ANSWERED"&&result.answer===c.answer}
  }).pipe(Effect.provide(layer(r,root,arm)),Effect.provide(r.NodePosixServicesLive))
  yield* save(join(root,`${arm}-${c.id}.json`),row)
  return {caseId:c.id,arm,correct:row.correct,status:row.result.status,hops:row.result.hops.length}
})
const audit = root => Effect.gen(function* () {
  const p=yield* scope(root),r=yield* loadRuntime(),rows=[]
  for(const c of p.cases.filter(c=>c.split==="test"))rows.push(yield* one(root,p,r,"trained",c,"AUDIT"))
  return {freshProcess:true,pid:process.pid,parentPid:process.ppid,rows}
})
const run = root => Effect.gen(function* () {
  const p=yield* scope(root),r=yield* loadRuntime()
  yield* need(!(yield* io(()=>readdir(root))).includes("started.json"),"A partial study must not be rerun")
  yield* save(join(root,"started.json"),{at:new Date().toISOString(),pid:process.pid})
  const modelBytes=yield* io(()=>fetchStudyBytes({url:p.transport+"/models",method:"GET",timeoutMs:10000,maximumResponseBytes:1048576}))
  const models=yield* checked(()=>JSON.parse(modelBytes))
  yield* need(models.data?.some(m=>m.id===p.model),"NOT_READY: selected model absent")
  yield* save(join(root,"reachability.json"),{at:new Date().toISOString(),selectedModel:p.model,status:"REACHABLE"})
  for(const arm of ["frozen","trained"]) yield* Effect.gen(function* () {const runtime=yield* r.CanonicalAtomV2DurableRuntime;yield* r.seedEvidenceExample(runtime,p.nodes)}).pipe(Effect.provide(layer(r,root,arm)),Effect.provide(r.NodePosixServicesLive))
  const rows=[]
  for(const c of p.cases.filter(c=>c.split==="test"))rows.push(yield* one(root,p,r,"frozen",c,"AUDIT"))
  for(const c of p.cases.filter(c=>c.split==="train"))rows.push(yield* one(root,p,r,"trained",c,"TRAIN"))
  const restart=yield* io(async()=>{
    const pending=promisify(execFile)(process.execPath,[fileURLToPath(import.meta.url),"audit",root],{cwd:process.cwd(),timeout:240000,maxBuffer:1048576})
    const spawnedPid=pending.child.pid
    const {stdout}=await pending
    const witness={...JSON.parse(stdout),spawnedPid}
    checkWorker({pid:process.pid},witness,true)
    return witness
  })
  yield* save(join(root,"summary.json"),{rows,restart,checkpoint:p.checkpoint,claim:p.claim,programLearning:false})
  return {rows,restart}
})
const check = root => Effect.gen(function* () {
  // Offline replay does not reuse the live authorization or contact any provider.
  const p=yield* json(join(root,"plan.json")),summary=yield* json(join(root,"summary.json")),r=yield* loadRuntime()
  yield* need(p.contract==="hswm-evidence-study/v1"&&summary.restart.freshProcess===true,"Completed pinned study required")
  const access=yield* json(join(root,"access.json")), start=yield* json(join(root,"started.json"))
  yield* need(access.planSha256===hash(yield* read(join(root,"plan.json"))),"Plan bytes differ from registered study")
  yield* need(p.restartEvidence===undefined||p.restartEvidence==="parent-child/v1","Unknown restart evidence profile")
  yield* need([sourceIdFeedback,literalFeedback].includes(p.feedbackProfile??sourceIdFeedback),"Unknown recorded feedback profile")
  const schedule=yield* checked(()=>studyEpisodes(p.cases,summary.rows,summary.restart.rows))
  const processEvidence=yield* checked(()=>checkWorker(start,summary.restart,p.restartEvidence==="parent-child/v1"))
  const evaluatorSha256=hash(yield* read(new URL("./terminal-evidence.mjs",import.meta.url)))
  const criteria=yield* checked(()=>openTerminalCriteria(p.terminalCriteria,p.cases,p.nodes,evaluatorSha256))
  yield* need(p.feedbackProfile!==literalFeedback || criteria!==null,"Qualified training lacks its registered terminal criteria")
  const corpus=new Map(p.nodes.map(n=>[n.id,n.source]))
  const presentation=p.presentation??"source_evidence_tail"
  yield* need(["source_evidence_tail","evidence_action_compact"].includes(presentation),"Unknown recorded presentation")
  const rows=[...summary.rows,...summary.restart.rows], policyHops=[], terminalRows=[]
  const inventory=async directory=>{const rows=[];for(const e of await readdir(directory,{withFileTypes:true})){
    const path=join(directory,e.name)
    if(e.isDirectory())rows.push(...await inventory(path));else if(e.isFile())rows.push([path,hash(await readFile(path))]);else throw new Error("Unexpected native store entry")
  }return rows.sort((a,b)=>a[0].localeCompare(b[0]))}
  const before=yield* io(async()=>[...await inventory(join(root,"frozen")),...await inventory(join(root,"trained"))])
  let calls=0,tokenSubtotal=0,unknownUsage=0
  for(const [index,row] of rows.entries()){
    const saved=yield* json(join(root,`${row.arm}-${row.caseId}.json`)),c=p.cases.find(c=>c.id===row.caseId)
    yield* need(!!c&&saved.result.hops.length<=p.maximumHops,"Unknown question or hop budget violation")
    yield* need(saved.caseId===row.caseId&&saved.arm===row.arm&&saved.mode===schedule[index].mode&&
      row.status===saved.result.status&&row.hops===saved.result.hops.length,"Summary and saved episode differ")
    const observed=saved.result.status==="ANSWERED"?saved.result.answer:null
    const correct=c.answer===null?saved.result.status==="ABSTAINED":saved.result.status==="ANSWERED"&&observed===c.answer
    yield* need(correct===row.correct&&correct===saved.correct,"Terminal scalar outcome mismatch")
    if(saved.mode==="AUDIT")yield* need(saved.before===saved.after&&saved.result.hops.every(h=>h.result.readback===null),"Frozen audit wrote W")
    yield* Effect.gen(function* () {
      const runtime=yield* r.CanonicalAtomV2DurableRuntime,state=(yield* runtime.snapshot).canonical
      const native=content=>runtime.readContent(content).pipe(Effect.map(b=>JSON.parse(new TextDecoder().decode(b))))
      const receipt=yield* native(saved.result.receiptContent)
      yield* need(receipt.answer===observed&&receipt.status===saved.result.status&&receipt.hops.length===saved.result.hops.length,"Native traversal mismatch")
      yield* need((receipt.presentation??"source_evidence_tail")===presentation,"Traversal presentation differs from plan")
      yield* need(receipt.mode===saved.mode&&receipt.questionSha256===r.contextHash(c.question),"Traversal question or phase mismatch")
      let terminalAction=null, presented=new Map()
      for(const [hopIndex,h] of saved.result.hops.entries()){
        const trace=h.result.execution.trace; yield* need(trace!==null,"Actual execution trace missing")
        const stored=yield* native(trace.traceContent),request=yield* native(stored.requestContent),response=yield* native(stored.responseContent)
        const wire=yield* native(stored.transport.request),reply=yield* native(stored.transport.response)
        const selection=request.assembly.selection, nativeHop=receipt.hops[hopIndex]
        const atomFor=key=>state.atoms.find(a=>isDeepStrictEqual(a.key,key))
        const selectedAtom=atomFor(selection.policyKey)
        yield* need(selectedAtom?.kind==="semantic_context_policy"&&selectedAtom.lifecycle==="ADMITTED"&&
          isDeepStrictEqual(selectedAtom.content,selection.policyContent)&&
          isDeepStrictEqual(nativeHop.policyBefore,selection.policyKey)&&
          isDeepStrictEqual(nativeHop.trace,trace.traceContent),"Native policy read is not bound to this hop")
        yield* need((h.result.proposal===null)===(h.result.readback===null)&&
          isDeepStrictEqual(nativeHop.policyAfter,h.result.readback?.atom.key??null),"Proposal/readback pair differs")
        calls++
        const actualRequest=yield* json(join(root,`wire-${calls}-request.json`)),actualResponse=yield* json(join(root,`wire-${calls}-response.json`))
        yield* need(actualResponse.arm===row.arm&&actualResponse.caseId===row.caseId&&stored.prediction===trace.prediction&&r.contextHash(request.assembly)===r.contextHash(h.result.execution.assembly)&&
          request.prompt===wire.messages[0].content&&r.contextHash(wire)===r.contextHash(actualRequest)&&r.contextHash(reply)===r.contextHash(actualResponse.response)&&
          response.prediction===stored.prediction&&r.contextHash(JSON.parse(reply.choices[0].message.content))===r.contextHash(response),"Native execution differs from actual model wire")
        yield* need(request.presentation===presentation,"Native request presentation differs from plan")
        const rendered=yield* r.renderContextPrompt(request.assembly,presentation)
        yield* need(rendered===request.prompt,"Native frames do not reproduce recorded wire prompt")
        if (p.feedbackProfile !== literalFeedback)
          yield* need(h.result.assessment.source==="AUTHORED_PER_HOP_REFERENCE_NOT_CAUSAL_CREDIT","Recorded source-ID feedback has a different evaluator")
        if (p.feedbackProfile === literalFeedback) {
          const feedback=yield* checked(()=>studyFeedback(literalFeedback,criteria?.get(c.id),p.terminalCriteria.sha256,c,p.nodes,
            {selection,assembly:request.assembly,trace:stored},receipt.visited.slice(0,hopIndex+1)))
          const outcome=yield* native(JSON.parse(h.result.assessment.observed).outcome)
          yield* need((saved.mode==="TRAIN")===(h.result.proposal!==null),"Qualified TRAIN requires the observed admission")
          const learned=h.result.proposal ? yield* native(h.result.proposal.outcomeContent) : null
          yield* checked(()=>verifyHopFeedback(feedback,h.result.assessment,outcome,learned,trace.traceContent,selection))
        }
        if(criteria && hopIndex===saved.result.hops.length-1 && ["ANSWERED","ABSTAINED"].includes(receipt.status)){
          const terminal=yield* checked(()=>verifiedTerminalAction(receipt,request,response.prediction,rendered,corpus,
            id=>r.evidenceExampleKey("source:"+id)))
          terminalAction=terminal.action
          presented=terminal.presented
        }
        if(Number.isSafeInteger(reply.usage?.total_tokens))tokenSubtotal+=reply.usage.total_tokens;else unknownUsage++
        let successor=null
        if(h.result.proposal){
          const atom=atomFor(h.result.proposal.policyKey)
          yield* need(atom?.kind==="semantic_context_policy"&&atom.lifecycle==="ADMITTED"&&
            isDeepStrictEqual(atom.key,h.result.readback.atom.key)&&
            isDeepStrictEqual(atom.content,h.result.readback.atom.content),"Admitted successor differs from readback")
          yield* need(r.contextHash(yield* native(atom.content))===r.contextHash(h.result.proposal.policy),"Stored W differs from proposal")
          successor={key:atom.key,sha256:atom.content.sha256}
        }
        policyHops.push({arm:row.arm,mode:saved.mode,selected:{key:selectedAtom.key,sha256:selectedAtom.content.sha256},successor})
      }
      if(criteria){
        const score=yield* checked(()=>gradeTerminal(criteria.get(c.id),receipt.status,receipt.answer,terminalAction,presented))
        yield* need(score.scalarCorrect===row.correct,"Secondary evaluator disagrees on original scalar metric")
        terminalRows.push({caseId:c.id,arm:row.arm,mode:saved.mode,score:{...score,
          terminalStatus:receipt.status,traversalSha256:saved.result.receiptContent.sha256,
          finalTraceSha256:receipt.hops.at(-1)?.trace?.sha256??null}})
      }
    }).pipe(Effect.provide(layer(r,root,saved.arm)),Effect.provide(r.NodePosixServicesLive))
  }
  const after=yield* io(async()=>[...await inventory(join(root,"frozen")),...await inventory(join(root,"trained"))])
  yield* need(r.contextHash(before)===r.contextHash(after),"Checker changed native store bytes")
  yield* need(calls<=p.maximumCalls&&calls===(yield* io(()=>readdir(root))).filter(n=>/^wire-\d+-request.json$/.test(n)).length,"Call count mismatch")
  const policyReuse=yield* checked(()=>checkPolicyReuse(policyHops,processEvidence))
  const terminalEvidence=criteria ? {profile:terminalProfile,criterionSha256:p.terminalCriteria.sha256,
    evaluatorSha256,paired:yield* checked(()=>pairTerminalScores(p.cases,terminalRows))}
    : {status:"NO_PRERECORDED_TERMINAL_CRITERIA"}
  return {status:"PASS",processEvidence,policyReuse,terminalEvidence,
    ...(p.feedbackProfile===undefined?{}:{feedbackProfile:p.feedbackProfile}),rows:rows.length,calls,tokenSubtotal,unknownUsage,nativeFilesUnchanged:before.length,scope:"TERMINAL_OUTCOME_AND_NATIVE_TRACE_INTEGRITY_NOT_INDEPENDENT_W_GRADIENT_PROOF"}
})
const main=args=>{
  if(args.length===0||args[0]==="--help")return Effect.succeed(help)
  const [command,raw,model,usl,presentation,feedbackProfile]=args,root=resolve(raw??"")
  if(command==="inspect-usl")return buildCorpus(root).pipe(Effect.map(nodes=>({status:"LOCAL_CONTEXT_BUILT_NOT_EXECUTED",nodes:nodes.length,
    edges:nodes.reduce((n,x)=>n+x.edges.length,0),contextBytes:nodes.map(n=>({id:n.id,bytes:Buffer.byteLength(JSON.stringify(n.navigation)),roles:n.navigation.links.map(l=>l.participants.map(p=>p.role)),limitsReached:n.navigation.coverage.limitsReached}))})))
  if(command==="prepare")return args.length>6?Effect.fail(new Error(help)):prepare(root,model,usl,presentation,feedbackProfile)
  if(command==="run")return run(root)
  if(command==="audit")return audit(root)
  if(command==="check")return check(root)
  return Effect.fail(new Error(help))
}
process.exitCode = await runArgvProcessMain({refusalPrefix:"EVIDENCE_STUDY_REFUSED",program:args=>main(args).pipe(Effect.map(value=>typeof value==="string"?value:JSON.stringify(value)+"\n")),describeFailure:String},process.argv.slice(2))
