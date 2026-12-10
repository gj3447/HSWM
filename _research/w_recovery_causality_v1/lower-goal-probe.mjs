/** Invoke the pinned lower runtime in a new process per condition, goal and policy; no oracle in the worker packet. */
import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {readFileSync,writeFileSync,existsSync} from "node:fs"
import {resolve,join} from "node:path"
import {spawnSync} from "node:child_process"
import {lowerGoalEvent} from "./lower-goal-event.mjs"

const [root,sourceDir,packageDir] = process.argv.slice(2)
const spec=JSON.parse(readFileSync(join(root,"actors.json")))
const script=readFileSync(join(root,"lower-worker.mjs"),"utf8")
const manifest=JSON.parse(readFileSync(join(sourceDir,"manifest.json")))
const sha=bytes=>createHash("sha256").update(bytes).digest("hex")
assert.equal(sha(Buffer.from(script)),spec.workerSha256)
for (const mode of ["assigned","requested"]) for (const goal of ["commonjs","module"]) {
  for (const branch of ["bias","contextual"]) {
    const child=spec.lower[branch], dir=join(root,"journals",child.directory)
    const files=manifest.cases.map((row,i)=>{
      const path=resolve(sourceDir,row.sourceSha256+".js")
      return {id:"case-"+i,sha256:row.sourceSha256,path,
        event:lowerGoalEvent(readFileSync(path),row.sourceSha256,row.goal==="CJS"?"commonjs":"module",goal,mode)}
    })
    const packet={...spec.common,root:dir,policyKey:child.policyKey,expectedJournalHead:child.head,files,independentRules:false}
    const name=mode+"-"+goal+"-"+branch
    const target=join(root,name+".json")
    assert.ok(!existsSync(target),"Use a new output for each probe")
    const execution=spawnSync(process.execPath,["--input-type=module","-e",script,JSON.stringify(packet)],
                                {cwd:packageDir,env:{},encoding:"utf8",timeout:210000,maxBuffer:524288})
    assert.equal(execution.error,undefined)
    assert.equal(execution.signal,null)
    assert.equal(execution.status,0,execution.stderr.slice(-1200))
    const rows=JSON.parse(execution.stdout)
    assert.equal(rows.length,files.length)
    for (const [i,row] of rows.entries()) {
      assert.equal(row.id,files[i].id)
      assert.equal(row.sourceSha256,files[i].sha256)
      assert.equal(row.eventSha256,sha(Buffer.from(JSON.stringify(files[i].event))))
      assert.equal(row.processId,execution.pid)
      assert.notEqual(row.processId,process.pid)
      assert.deepEqual(row.policyKey,child.policyKey)
      assert.equal(row.journalHeadSha256,child.head)
      assert.equal(row.evidenceSha256,child.evidenceSha256)
      assert.equal(row.exit,null)
      assert.ok(["0","1"].includes(row.prediction))
    }
    writeFileSync(target,JSON.stringify({phase:name,pid:execution.pid,parentPid:process.pid,rows})+"\n",{flag:"wx"})
  }
}
