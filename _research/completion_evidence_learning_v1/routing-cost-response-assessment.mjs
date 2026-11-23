/** Reassess an already-returned final response, without model or native store writes. */
import { readFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { judge } from "./judgment-domain.mts"
import { assessShort } from "./short-judgment.mts"
import { canonical, sha256 } from "./domain.mts"

export const reassess = async (dir, segment) => {
  const original = JSON.parse(await readFile(join(dir, "plan.json")))
  const byId = new Map(original.cases.map(c => [c.id, c]))
  const seen = new Set(), rows = []
  for (const op of segment.operations) {
    const c = byId.get(op.case_id)
    if (!c || seen.has(op.arm + "|" + c.id)) throw new Error("case absent or repeated")
    seen.add(op.arm + "|" + c.id)
    const wire = join(dir, op.arm, "wire"), id = op.wire_ids.at(-1)
    const finalBytes = await readFile(join(wire, id + "-response.body"))
    const envelope = JSON.parse(await readFile(join(wire, id + "-response.json")))
    const resp = JSON.parse(finalBytes)
    if (envelope.label !== op.label || canonical(envelope.response)!==canonical(resp)) throw new Error("response mismatch")
    let output = null
    try { output = JSON.parse(resp.choices[0].message.content) } catch { /* invalid output stays a failure */ }
    const scored = !output || op.wire_ids.length!==2 ? judge(c, null, null)
      : op.operator==="direct" ? judge(c, output.prediction, output.uncertainty)
      : assessShort(c, output.prediction, output.uncertainty)
    if (op.row_status === "ROW_SAVED") {
      const row = JSON.parse(await readFile(join(dir,op.arm,"rows",op.label+".json")))
      if (canonical(row.assessment)!==canonical(scored)) throw new Error("independent scorer mismatch: "+op.label)
    }
    rows.push({caseId:c.id,arm:op.arm,operator:op.operator,source:op.row_status,correct:scored.correct,labelCorrect:scored.labelCorrect,finalBodySha256:sha256(finalBytes)})
  }
  return {contract:"hswm-archived-response-reassessment/v1", scope:"Pure scorer on original sent/returned bytes, no inference, no claim of a missing native row.", rows}
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [dir,segment] = process.argv.slice(2)
  const result=await reassess(dir,JSON.parse(await readFile(segment)))
  console.log(JSON.stringify(result,null,2))
}
