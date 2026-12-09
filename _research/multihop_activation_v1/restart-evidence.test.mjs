import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import test from "node:test"
import { checkPolicyReuse, checkWorker, studyEpisodes } from "./restart-evidence.mjs"

const cases = ["a","b","c","d","e"].map((id,i)=>({id,split:i<2?"train":"test"}))
const rows = (ids,arm)=>ids.map(caseId=>({arm,caseId}))
const parent = [...rows(["c","d","e"],"frozen"), ...rows(["a","b"],"trained")]
const audit = rows(["c","d","e"],"trained")
const policy = (atomUid,revisionId,hex)=>({
  key:{schemaVersion:"example",lineageId:"run",atomUid,revisionId},sha256:hex.repeat(64),
})
const p0=policy("root",0,"a"), p1=policy("root",1,"b"), p2=policy("root",2,"c"), leaf=policy("leaf",0,"d")
const hop = (arm,mode,selected,successor=null)=>({arm,mode,selected,successor})
const train=[hop("frozen","AUDIT",p0),hop("trained","TRAIN",p0,p1),hop("trained","TRAIN",p1,p2)]

test("audits the exact train/test split and chronological wire order",()=>{
  assert.equal(studyEpisodes(cases,parent,audit).length,8)
  assert.throws(()=>studyEpisodes(cases,parent,[audit[0],audit[0],audit[2]]))
  assert.throws(()=>studyEpisodes(cases,[...parent].reverse(),audit))
  assert.throws(()=>studyEpisodes([...cases.slice(0,4),cases[0]],parent,audit))
})

test("separates an observed parent/child pair from legacy or inconsistent process metadata",async()=>{
  const child=promisify(execFile)(process.execPath,["-p","JSON.stringify({pid:process.pid,parentPid:process.ppid})"])
  const spawnedPid=child.child.pid
  const actual={freshProcess:true,...JSON.parse((await child).stdout),spawnedPid}
  assert.equal(checkWorker({pid:process.pid},actual,true),"MATCHED_PARENT_AND_CHILD")
  assert.equal(checkWorker({}, {freshProcess:true},false),"LEGACY_NO_PROCESS_WITNESS")
  assert.throws(()=>checkWorker({}, {freshProcess:true},true))
  assert.throws(()=>checkWorker({}, {freshProcess:true,parentPid:1},false))
  assert.throws(()=>checkWorker({pid:actual.pid},actual,true))
  assert.throws(()=>checkWorker({pid:process.pid},{...actual,spawnedPid:process.pid},true))
})

test("counts only reads of the latest admitted key and digest in the trained audit",()=>{
  const events=[...train,hop("trained","AUDIT",leaf),hop("trained","AUDIT",p2)]
  assert.deepEqual(checkPolicyReuse(events,"MATCHED_PARENT_AND_CHILD"),{
    status:"RESTARTED_SUCCESSOR_READ",admissions:2,successorReads:1,initialReadsAfterRestart:1,reusedLineages:1,reusedPolicies:[p2],
  })
  assert.equal(checkPolicyReuse(events,"LEGACY_NO_PROCESS_WITNESS").status,"MATCH_WITHOUT_PROCESS_WITNESS")
  assert.equal(checkPolicyReuse([...train,hop("trained","AUDIT",leaf)],"MATCHED_PARENT_AND_CHILD").status,"NO_TRAINED_POLICY_READ")
  assert.equal(checkPolicyReuse([hop("trained","TRAIN",p0),hop("trained","AUDIT",p0)],"MATCHED_PARENT_AND_CHILD").status,"NO_ADMITTED_UPDATE")
})

test("rejects stale policies, altered content, cross-lineage updates and audit writes",()=>{
  for(const invalid of [
    hop("trained","AUDIT",p1), hop("trained","AUDIT",{...p2,sha256:p0.sha256}),
    hop("trained","TRAIN",p2,policy("leaf",3,"e")), hop("trained","TRAIN",p2,policy("root",4,"e")),
    hop("trained","AUDIT",p2,policy("root",3,"e")), hop("frozen","AUDIT",p2),
  ]) assert.throws(()=>checkPolicyReuse([...train,invalid],"MATCHED_PARENT_AND_CHILD"))
})
