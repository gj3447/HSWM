/** Read-only factorial intervention on the operator path of the archived three-hop task. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const sha = bytes => createHash("sha256").update(bytes).digest("hex")
const [archive, runtime, protocolSha256] = process.argv.slice(2)
assert.equal(protocolSha256, "089f6c50be5a70e12cbf4257647017b9b1b70f854e6dcafd0ba6199714a8874d")
const files = {
  "plan.json":"bdc4fa0381cc6c15d344c95779b15c67f4a397fd456bc330061a8cbffbf9f406",
  "initial-state.json":"f7fa0999fd71cb7f33b00377464703d405b149752d728ef433495447e3745359",
  "final-state.json":"ca387ba922b0fb537e5adeebf11466e8792354fd7a81931eb59f3b76e7aa39fa",
  "baseline-0.json":"5f221c766f5545889f77059b8567bb72ec88507ec21585d00cb33742b085cb5e",
  "baseline-1.json":"7774fac529bb69a4634d0087ca4aa4634f709321d56c0936ad1e267bd5989f4d",
  "final-0.json":"57f6ffef8df65476f6cb65dd667b0d5e6d79b5e266cb1e4394377e958eebf86f",
  "final-1.json":"2db6200bc82876ceaf8fc65e30f7757572fbcc37a0c0d58310fda03e819132c5",
}
function record(path, expected) {
  const bytes = readFileSync(path)
  assert.equal(sha(bytes), expected, "input digest mismatch: " + path)
  return JSON.parse(bytes)
}
const input = name => record(join(archive, name), files[name])
function content(descriptor) {
  assert.match(descriptor.sha256, /^[0-9a-f]{64}$/)
  const bytes = readFileSync(join(archive, "native/objects", descriptor.sha256))
  assert.equal(bytes.length, descriptor.byteLength)
  assert.equal(sha(bytes), descriptor.sha256)
  return JSON.parse(bytes)
}
const plan = input("plan.json")
const native = name => join(runtime, "dist", name + ".js")
const selector = "semantic-context-activation-domain"
const selectorSha256 = sha(readFileSync(native(selector)))
assert.equal(selectorSha256, plan.pins.find(p => p.path.endsWith("/" + selector + ".js"))?.sha256,
  "the compiled native selector must match the original trial bytes")
const { buildContextPlan } = await import(pathToFileURL(native("semantic-context-domain")))
const { chooseActivation } = await import(pathToFileURL(native(selector)))
const take = result => { if (result._tag !== "Right") throw Error(JSON.stringify(result.left)); return result.right }

const initial = input("initial-state.json"), learned = input("final-state.json")
const vertices = ["entry","left","right","left-leaf","right-leaf"]
const kinds = ["initial", "learned"]
const states = {initial, learned}
const nonPolicy = s => s.atoms.filter(a => a.kind !== "semantic_context_policy")
assert.deepEqual(nonPolicy(initial), nonPolicy(learned))
const policies = vertices.map(id => {
  const versions = kinds.map(kind => {
    const all = states[kind].atoms.filter(a => a.kind === "semantic_context_policy" && a.key.atomUid === "policy:" + id)
    const latest = all.reduce((a,b) => a.key.revisionId > b.key.revisionId ? a : b)
    assert.equal(latest.lifecycle, "ADMITTED")
    assert.equal(latest.content.mediaType, "application/vnd.hswm.context-activation-policy-v1+json")
    return {revision:latest.key.revisionId, sha256:latest.content.sha256, policy:content(latest.content)}
  })
  assert.equal(versions[0].revision, 0)
  assert.ok(versions[1].revision > 0)
  return versions
})
const cases = [], supports = [], paths = []
for (const [index, id] of ["positive","negative"].entries()) {
  const rows = [input(`baseline-${index}.json`), input(`final-${index}.json`)]
  const signal = rows[0].signal, target = signal > 0 ? "left" : "right"
  assert.equal(signal, index === 0 ? 0.8 : -0.8)
  const cache = new Map()
  const endpoints = []
  for (const [side, row] of rows.entries()) {
    const phase = side === 0 ? "baseline" : "final"
    assert.equal(row.phase, phase); assert.equal(row.index,index); assert.equal(row.signal,signal)
    assert.equal(row.blocked,false); assert.equal(row.result.status,"COMPLETED"); assert.equal(row.result.hops.length,3)
    const log = {vertices:[], choices:[]}
    for (const hop of row.result.hops) {
      const vertex = hop.stepKey.atomUid.slice("step:".length), bit = vertices.indexOf(vertex)
      assert.notEqual(bit,-1)
      const step = content(hop.stepContent), original = hop.result.execution.selection
      assert.equal(step.policyUid,"policy:" + vertex)
      assert.equal(original.policyKey.atomUid,step.policyUid)
      const state = states[kinds[side]]
      assert.deepEqual(state.atoms.find(a=>a.key.atomUid === hop.stepKey.atomUid && a.key.revisionId === hop.stepKey.revisionId)?.content,hop.stepContent)
      assert.equal(original.mode,"EXPLOIT")
      const event = hop.result.execution.assembly.payload.event
      const nativePlan = take(buildContextPlan({...step.spec,event},state))
      assert.equal(nativePlan.planSha256,hop.planSha256)
      assert.equal(original.planSha256,hop.planSha256)
      assert.deepEqual(original.features.values,[1,signal])
      const choices = policies[bit].map(({policy})=>take(chooseActivation(nativePlan,policy,original.features,"EXPLOIT")))
      assert.equal(original.policyContent.sha256,policies[bit][side].sha256)
      assert.equal(original.policyKey.revisionId,policies[bit][side].revision)
      assert.equal(choices[side].candidateId,original.candidateId)
      assert.deepEqual(choices[side].scores,original.scores)
      const next = Object.fromEntries(step.edges.map(e=>[e.candidateId,e.next?.atomUid ?? null]))
      assert.deepEqual(Object.keys(next).sort(),["left","right"])
      const local = {choices:choices.map(c=>c.candidateId), next}
      if (cache.has(vertex)) assert.deepEqual(cache.get(vertex),local,"observed contexts disagree for the same vertex and signal")
      cache.set(vertex,local)
      log.vertices.push(vertex); log.choices.push(original.candidateId)
      supports.push({case:id,vertex,phase,plan_sha256:hop.planSha256,step_sha256:hop.stepContent.sha256,
        trace_sha256:hop.result.execution.trace.traceContent.sha256,initial:local.choices[0],learned:local.choices[1]})
    }
    endpoints.push(log)
  }
  for (let mask=0;mask<32;mask++) {
    const seen=[], choices=[]
    let vertex="entry"
    while (vertex !== null) {
      assert.ok(!seen.includes(vertex) && seen.length < 3,"invalid continuation")
      const local=cache.get(vertex)
      assert.ok(local,`no archive support for ${id}/${vertex}`)
      const pick=local.choices[(mask >> vertices.indexOf(vertex)) & 1]
      seen.push(vertex); choices.push(pick)
      const next=local.next[pick]
      assert.ok(next === null || (typeof next === "string" && next.startsWith("step:")))
      vertex=next === null ? null : next.slice("step:".length)
    }
    assert.equal(choices.length,3)
    if (mask === 0 || mask === 31) assert.deepEqual({vertices:seen,choices},endpoints[mask===0?0:1])
    paths.push({case:id,mask,vertices:seen,choices,aligned:choices.filter(c=>c===target).length})
  }
  cases.push({id,signal,target})
}
const pins = policies.map((versions,i)=>({vertex:vertices[i],bit:i,
  initial_revision:versions[0].revision, initial_sha256:versions[0].sha256,
  learned_revision:versions[1].revision, learned_sha256:versions[1].sha256}))
console.log(JSON.stringify({schema:"hswm-multihop-path-factorial/v1",protocol_commit:"fbbae9cf9380b76afe3c21b013cee5e51d58e9b7",
  protocol_sha256:protocolSha256,source_revision:"5edffc984337050b63afe8093c88115886324a1a",
  selector_sha256:selectorSha256, plan_builder_sha256:sha(readFileSync(native("semantic-context-domain"))),
  analysis_sources:Object.fromEntries(["path-policy.py","path-policy.mjs"].map(name =>
    [name,sha(readFileSync(new URL(name,import.meta.url)))])),
  archived_files:files,new_model_calls:0,canonical_writes:0,endpoint:"OPERATOR_CHOICES_ALIGNED_WITH_AUTHORED_SIGNAL",
  case_scope:"TWO_UNBLOCKED_DEVELOPMENT_SIGNALS_AT_RECORDED_VERTEX_CONTEXTS",policies:pins,cases,supports,paths},null,2))
