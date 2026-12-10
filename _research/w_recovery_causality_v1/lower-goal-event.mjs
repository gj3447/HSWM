/** Bind the published finite delegate's three lexical gates to an explicit parse goal. */
import {createHash} from "node:crypto"

export function lowerGoalEvent(bytes, expectedSha, assignedGoal, requestedGoal, condition) {
  if (!["commonjs","module"].includes(assignedGoal) || !["commonjs","module"].includes(requestedGoal) ||
      !["assigned","requested"].includes(condition)) throw Error("Unknown parse goal or intervention")
  if (createHash("sha256").update(bytes).digest("hex")!==expectedSha) throw Error("Source bytes differ from the pinned input")
  const text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes)
  const cjs=(condition==="assigned" ? assignedGoal : requestedGoal)==="commonjs"
  // Keep the exact cue definitions of inputs() at 6887127, including occurrences in comments and function bodies.
  return JSON.stringify({sourceSha256:expectedSha,requestedGoal,assignedGoal,
    exportInCjs:Number(cjs && /^\s*export\s/mu.test(text)),importInCjs:Number(cjs && /^\s*import\s/mu.test(text)),
    returnInEsm:Number(!cjs && /^\s*return\s/mu.test(text))})
}
