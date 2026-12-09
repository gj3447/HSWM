/** Re-render archived requests without invoking a provider or running a learning step. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = fileURLToPath(new URL(".", import.meta.url))
const publicPin = "57c0d350b5aed25e8ffdb5c99d0d143c5fcb9b4d13cc967dd45285d289254d66"
const nativePrefix = "urn:hswm:kg:node:sym:Concept:hswm-live-w-20261209-"
const namespace = "urn:hswm:evidence-presentation-audit:"
const sourceRevision = "32401569b5a92298e0ee49cd9e43e5a0d7101bfa"
const sha = bytes => createHash("sha256").update(bytes).digest("hex")
const fromJson = bytes => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))

function pinned(path, digest) {
  const bytes = readFileSync(path)
  assert.equal(sha(bytes), digest, "Source bytes differ at " + path)
  return bytes
}

function expandRoles(compact) {
  const { sourceContract, rolePool, frames, contract, ...rest } = compact
  assert.equal(contract, "hswm-context-role-pool/v1")
  return { ...rest, contract: sourceContract, frames: frames.map(frame => ({
    ...frame, roles: frame.roles.map(index => {
      assert.ok(Number.isInteger(index) && index >= 0 && index < rolePool.length, "Invalid role reference")
      return rolePool[index]
    })
  })) }
}

async function audit(root, runtimeFile) {
  const receipt = fromJson(pinned(resolve(here, "../../evidence/hswm_live_w_2026-12-09", publicPin + ".json"), publicPin))
  const plan = fromJson(pinned(join(root, "plan.json"), receipt.plan_sha256))
  const { renderContextPrompt } = await import(pathToFileURL(runtimeFile))
  function render(assembly, mode) {
    const result = renderContextPrompt(assembly, mode)
    assert.equal(result._tag, "Right", "Native rendering refused " + mode)
    return result.right
  }
  const rows = []
  for (const episode of receipt.episodes) {
    const object = hash => pinned(join(root, episode.arm, "objects", hash), hash)
    const item = plan.cases.find(c => c.id === episode.case_id)
    for (const [index, hop] of episode.hops.entries()) {
      const trace = fromJson(object(hop.trace_sha256))
      const request = fromJson(object(trace.requestContent.sha256))
      assert.equal(hop.wire_request, trace.transport.request.sha256)
      assert.equal(hop.wire_response, trace.transport.response.sha256)
      const raw = object(hop.wire_request), wire = fromJson(raw)
      const reply = JSON.parse(fromJson(object(hop.wire_response)).choices[0].message.content)
      assert.deepEqual(reply, fromJson(object(trace.responseContent.sha256)))
      assert.equal(JSON.parse(reply.prediction).action, hop.action)
      assert.equal(wire.model, receipt.model)
      assert.equal(wire.messages.length, 1)
      assert.ok(raw.equals(Buffer.from(JSON.stringify(wire))), "Wire serialization changed")
      assert.equal(request.assembly.selection.policyContent.sha256, hop.policy_sha256)

      const original = render(request.assembly, "source_evidence_tail")
      assert.equal(original, request.prompt)
      assert.equal(original, wire.messages[0].content)
      const candidate = render(request.assembly, "evidence_action_compact")
      const lines = candidate.split("\n"), pool = JSON.parse(lines[1])
      assert.deepEqual(expandRoles(pool), request.assembly.payload, "Frame reconstruction differs")
      const at = lines.indexOf("CURRENT EVIDENCE STEP")
      assert.ok(at >= 0)
      const menu = JSON.parse(lines[at + 1])
      const node = plan.nodes.find(n => "step:" + n.id === hop.vertex)
      assert.equal(menu.resource, node.id)
      assert.deepEqual(menu.edges, node.edges.map(edge => ({ edgeId: edge.id, resource: edge.resource })))
      assert.equal(JSON.parse(request.assembly.payload.event).question, item.question)
      const candidateWire = Buffer.from(JSON.stringify({ ...wire, messages: [{ ...wire.messages[0], content: candidate }] }))

      const label = episode.case_id, arm = episode.arm
      let nativeNode = "hop-" + label + "-" + arm + "-" + index
      if (episode.mode === "TRAIN") {
        const update = receipt.updates.findIndex(u => u.case_id === label && u.trace_sha256 === hop.trace_sha256)
        assert.ok(update >= 0, "This historical TRAIN hop must bind an admitted update")
        nativeNode = "update-" + update
      }
      const next = item.route[item.route.indexOf(node.id) + 1]
      const expected = menu.edges.find(edge => edge.resource === next)
      assert.ok(node.id === item.route[0] && (item.answer === null || expected), "Unexpected archived case or missing reference edge")
      rows.push({
        "@id": namespace + arm + "-" + label + "-" + (index + 1), "@type": "WireComparison",
        "prov:wasDerivedFrom": { "@id": nativePrefix + nativeNode },
        caseId: label, mode: episode.mode, arm, hop: index + 1, source: node.id,
        operator: hop.operator, policyRevision: hop.revision, policySha256: hop.policy_sha256,
        observedAction: hop.action, archivedTrace: hop.trace_sha256, observedResponse: hop.wire_response,
        expectedRootAction: expected ? "FOLLOW" : "ABSTAIN", ...(expected ? { expectedEdge: expected.edgeId } : {}),
        observedRequest: hop.wire_request, candidateRequest: sha(candidateWire),
        observedBytes: raw.byteLength, candidateBytes: candidateWire.byteLength, edges: menu.edges,
        frameRoles: request.assembly.payload.frames.reduce((sum, frame) => sum + frame.roles.length, 0),
        pooledRoles: pool.rolePool.length, oldEndsInCopyInstruction: original.split("\n").at(-1).includes("Copy the requested text"),
        oldHasSeparateEdgeMenu: original.split("\n").includes("CURRENT EVIDENCE STEP"),
        candidateNamesOutputActions: ["FOLLOW", "ANSWER", "ABSTAIN"].every(action => lines.at(-1).includes(action))
      })
    }
  }
  assert.equal(rows.length, receipt.calls)
  return {
    "@context": { "@vocab": namespace, prov: "http://www.w3.org/ns/prov#" },
    "@id": namespace + "20261209-root", "@type": "prov:Activity",
    "prov:used": { "@id": nativePrefix + "traversal-source" },
    rendererSource: { "@id": "https://github.com/gj3447/HSWM/commit/" + sourceRevision },
    scope: "FIXED_REAL_REQUESTS_RENDER_ONLY", publicReceiptSha256: publicPin, sourcePlanSha256: receipt.plan_sha256,
    nativeRendererSha256: sha(readFileSync(runtimeFile)), newModelCalls: 0, sharedStateWrites: 0, requests: rows.length,
    observedBytes: rows.reduce((sum, row) => sum + row.observedBytes, 0),
    candidateBytes: rows.reduce((sum, row) => sum + row.candidateBytes, 0), rows
  }
}

const [root, renderer] = process.argv.slice(2)
if (!root || process.argv.length > 4) throw Error("usage: node presentation-audit.mjs PRIVATE_RUN [BUILT_RENDERER_JS]")
const file = renderer ? resolve(renderer) : resolve(here, "../../src/hswm/effect-runtime/dist/semantic-context-presentation-domain.js")
console.log(JSON.stringify(await audit(resolve(root), file), null, 2))
