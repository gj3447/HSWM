import test from "node:test"
import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {lowerGoalEvent} from "./lower-goal-event.mjs"
const fixture=Buffer.from("import './fixture.js';\nexport const a = 1;\nfunction f(){\n return a;\n}\n")
const sha=createHash("sha256").update(fixture).digest("hex")
test("changes only the source-derived gates when an ESM request reaches a CJS-assigned file",()=>{
  const old=JSON.parse(lowerGoalEvent(fixture,sha,"commonjs","module","assigned"))
  const next=JSON.parse(lowerGoalEvent(fixture,sha,"commonjs","module","requested"))
  assert.deepEqual(old,{...next,exportInCjs:1,importInCjs:1,returnInEsm:0})
  assert.deepEqual(next,{...old,exportInCjs:0,importInCjs:0,returnInEsm:1})
  assert.equal(old.requestedGoal,"module");assert.equal(old.assignedGoal,"commonjs")
})
test("the positive control reproduces identical events and changed source bytes are refused",()=>{
  for(const goal of ["commonjs","module"]) assert.equal(lowerGoalEvent(fixture,sha,goal,goal,"requested"),lowerGoalEvent(fixture,sha,goal,goal,"assigned"))
  assert.throws(()=>lowerGoalEvent(Buffer.from("different"),sha,"commonjs","module","requested"))
  assert.throws(()=>lowerGoalEvent(fixture,sha,"commonjs","guess","requested"))
})
