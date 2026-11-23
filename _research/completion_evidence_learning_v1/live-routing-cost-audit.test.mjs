import assert from "node:assert/strict"
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createHash } from "node:crypto"
import test from "node:test"
import { audit } from "./live-routing-cost-audit.mjs"

const save = (path, value) => writeFile(path, JSON.stringify(value))
const digest = async path => (await import("node:crypto")).createHash("sha256").update(await (await import("node:fs/promises")).readFile(path)).digest("hex")
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : value !== null && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}` : JSON.stringify(value)

const child = async (root, id, operator, cases) => {
  const directory = join(root, id)
  await mkdir(join(directory, "rows"), { recursive: true })
  await mkdir(join(directory, "wire"))
  const plan = { contract: "hswm-live-routing-cost/v1", arm: id, root: directory, parentRoot: root, maxTokens: 16, maximumCalls: 60, maximumTokens: 2000,
    cases: cases.map(c => ({ id: c.id, panel: c.panel ?? "primary" })) }
  const planPath = join(directory, "plan.json")
  await save(planPath, plan)
  let wireId = 1
  for (const c of cases) {
    const response = { usage: { prompt_tokens: c.input, completion_tokens: c.output, total_tokens: c.input + c.output } }
    await save(join(directory, "wire", `${wireId}-request.json`), { model: "fixture", max_tokens: 16 })
    await save(join(directory, "wire", `${wireId}-response.json`), { elapsedMs: c.elapsed, response })
    await writeFile(join(directory, "wire", `${wireId}-request.body`), JSON.stringify({ model: "fixture", max_tokens: 16 }))
    await writeFile(join(directory, "wire", `${wireId}-response.body`), JSON.stringify(response))
    await save(join(directory, "rows", `${c.id}.json`), { label: `${c.id}-${c.operator ?? operator}`, caseId: c.id, panel: c.panel, operator: c.operator ?? operator, wireIds: [wireId], tokens: c.input + c.output, elapsedMs: c.elapsed,
      status: "COMPLETE", assessment: { correct: c.grounded, labelCorrect: c.label }, route: c.route })
    wireId++
  }
  return { id, root: directory }
}

test("audits raw provider tokens and reports a paired routing difference", async () => {
  const root = await mkdtemp(join(process.env.STORAGE_MEMORY_TMPDIR ?? tmpdir(), "routing-audit-"))
  try {
    const names = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta"]
    const cases = [...Array(24).keys()].map(index => ({ id: `p${index}`, panel: "primary", question: `Primary claim ${index} has deliberately many plain words to force the reasoned operator.` })).concat(names.map(name => ({ id: `t${name}`, panel: "trigger", question: "Brief claim" })))
    const baselineRows = cases.map((c, index) => ({ ...c, input: 10 + index, output: 2, elapsed: 4, grounded: true, label: true }))
    const routedRows = cases.map((c, index) => ({ ...c, input: 10 + index, output: 2, elapsed: 4, grounded: c.id !== "talpha", label: c.id !== "talpha", operator: c.panel === "trigger" ? "direct" : "reasoned", route: { selectedOperator: c.panel === "trigger" ? "direct" : "reasoned", eligible: c.panel === "trigger", elapsedMs: 0.1, rule: "fixture" } }))
    const fixtureBaseline = await child(root, "always_reasoned", "reasoned", baselineRows)
    const fixtureRouted = await child(root, "fixed_router", "reasoned", routedRows)
    const panelIds = { primary: cases.filter(c => c.panel === "primary").map(c => c.id), trigger: cases.filter(c => c.panel === "trigger").map(c => c.id) }
    const selectedCaseIdsSha256 = createHash("sha256").update(canonical(panelIds)).digest("hex")
    const plan = { contract: "hswm-live-routing-cost/v1", cases, selectedCaseIdsSha256,
      children: { always_reasoned: fixtureBaseline, fixed_router: fixtureRouted }, maximumCalls: 120, maximumTokens: 4000, caseSourceLockSha256: "fixture-lock" }
    const planPath = join(root, "plan.json")
    await save(planPath, plan)
    await save(join(root, "access.json"), { revoked: false, planSha256: await digest(planPath) })
    await save(join(root, "cases-source.json"), { contract: "hswm-live-routing-cases/v1", sourceLockSha256: "fixture-lock", cases, panelById: Object.fromEntries(cases.map(c => [c.id, c.panel])) })
    await save(join(root, "run-events.json"), { elapsedMs: 200, events: [
      ...baselineRows.map(c => ({ arm: "always_reasoned", caseId: c.id, label: `${c.id}-reasoned`, route: { selectedOperator: "reasoned" }, endToEndMs: c.elapsed })),
      ...routedRows.map(c => ({ arm: "fixed_router", caseId: c.id, label: `${c.id}-${c.operator}`, route: c.route, endToEndMs: c.elapsed })),
    ] })
    const result = await audit(root)
    assert.equal(result.totalTokens, baselineRows.reduce((sum, c) => sum + 2 * (c.input + c.output), 0))
    assert.equal(result.paired.tokenDifference, 0)
    assert.equal(result.paired.groundedDifference, -1)
    assert.deepEqual(result.paired.degradedGroundedCases, ["talpha"])
    assert.equal(result.arms.fixed_router.rawWire.inputTokens, baselineRows.reduce((sum, c) => sum + c.input, 0))
    assert.equal(result.paired.panels.primary.tokenDifference, 0)
    assert.equal(result.paired.panels.trigger.groundedDifference, -1)
    await writeFile(join(root, "fixed_router", "wire", "1-response.body"), JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }))
    await assert.rejects(audit(root), /response body differs from response envelope/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
