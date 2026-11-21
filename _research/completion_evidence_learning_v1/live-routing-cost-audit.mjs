#!/usr/bin/env node
/**
 * Independent read-only auditor for hswm-live-routing-cost/v1.
 *
 * It reconstructs provider-token usage and provider HTTP time from the raw
 * request/response wire files, rather than accepting a row or runner summary.
 * It deliberately reports no model, API price, tokenizer, process-start, store
 * initialization, or evaluator time as measured unless the run wrote it.
 */
import { readdir, readFile, writeFile } from "node:fs/promises"
import { resolve, join } from "node:path"
import { pathToFileURL } from "node:url"
import { createHash } from "node:crypto"

const sha256 = value => createHash("sha256").update(value).digest("hex")
const canonical = value => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`
  return JSON.stringify(value) ?? "null"
}
const die = message => { throw new Error(message) }
const readJson = async path => JSON.parse(await readFile(path, "utf8"))
const number = (value, label) => {
  if (!Number.isFinite(value) || value < 0) die(`invalid nonnegative number: ${label}`)
  return value
}
const actualUsage = (response, label) => {
  const usage = response?.usage
  if (!usage || typeof usage !== "object") die(`missing response usage: ${label}`)
  const input = number(usage.prompt_tokens ?? usage.input_tokens, `${label}.input_tokens`)
  const output = number(usage.completion_tokens ?? usage.output_tokens, `${label}.output_tokens`)
  const total = number(usage.total_tokens, `${label}.total_tokens`)
  if (input + output !== total) die(`response usage does not add up: ${label}`)
  return { inputTokens: input, outputTokens: output, totalTokens: total }
}
const assessment = row => ({
  grounded: row.assessment?.correct === true,
  labelCorrect: row.assessment?.labelCorrect === true,
  complete: row.status === "COMPLETE",
})

const files = async (directory, suffix) => (await readdir(directory)).filter(name => name.endsWith(suffix)).sort()
const childRoot = (root, arm) => typeof arm === "string" ? resolve(root, arm) : resolve(arm.root)

const auditArm = async (root, armRecord, rootPlan, rootAccess, eventByArmCase) => {
  const id = typeof armRecord === "string" ? armRecord : armRecord.id
  if (typeof id !== "string" || !id) die("arm has no id")
  const directory = childRoot(root, armRecord)
  const plan = await readJson(join(directory, "plan.json"))
  if (plan.contract !== "hswm-live-routing-cost/v1") die(`${id}: unsupported child contract`)
  const planBytes = await readFile(join(directory, "plan.json"))
  if (rootAccess.revoked !== false) die(`${id}: root access record is revoked`)
  if (rootAccess.planSha256 !== sha256(await readFile(join(root, "plan.json")))) die(`${id}: root access plan hash mismatch`)
  if (plan.arm !== undefined && plan.arm !== id) die(`${id}: child plan arm differs`)
  const rows = []
  for (const name of await files(join(directory, "rows"), ".json")) rows.push(await readJson(join(directory, "rows", name)))
  const requests = await files(join(directory, "wire"), "-request.json")
  const responses = await files(join(directory, "wire"), "-response.json")
  if (requests.length !== responses.length) die(`${id}: unmatched provider wire count`)
  const calls = new Map()
  for (const name of requests) {
    const n = Number(name.slice(0, name.indexOf("-")))
    if (!Number.isSafeInteger(n) || n < 1 || calls.has(n)) die(`${id}: malformed request name`)
    const responseName = `${n}-response.json`
    if (!responses.includes(responseName)) die(`${id}: missing response ${n}`)
    const request = await readJson(join(directory, "wire", name))
    const envelope = await readJson(join(directory, "wire", responseName))
    if (!envelope.response || typeof envelope.response !== "object") die(`${id}: missing raw response ${n}`)
    const usage = actualUsage(envelope.response, `${id}.wire.${n}`)
    const elapsedMs = number(envelope.elapsedMs, `${id}.wire.${n}.elapsedMs`)
    const requestBytes = await readFile(join(directory, "wire", `${n}-request.body`))
    const responseBytes = await readFile(join(directory, "wire", `${n}-response.body`))
    if (canonical(JSON.parse(new TextDecoder().decode(requestBytes))) !== canonical(request)) die(`${id}: request body differs from request envelope ${n}`)
    if (canonical(JSON.parse(new TextDecoder().decode(responseBytes))) !== canonical(envelope.response)) die(`${id}: response body differs from response envelope ${n}`)
    if (plan.maxTokens !== undefined && request.max_tokens !== plan.maxTokens) die(`${id}: wire max_tokens drift`)
    calls.set(n, { n, request, envelope, usage, elapsedMs })
  }
  const ids = [...calls].map(([n]) => n).sort((a, b) => a - b)
  if (!ids.every((n, i) => n === i + 1)) die(`${id}: non-contiguous wire IDs`)
  const plannedCases = new Map((plan.cases ?? rootPlan.cases ?? []).map(c => [c.id, c]))
  if (plannedCases.size === 0) die(`${id}: no frozen case list`)
  const seen = new Set(), normalized = []
  for (const row of rows) {
    if (typeof row.caseId !== "string" || typeof row.operator !== "string" || !Array.isArray(row.wireIds)) die(`${id}: malformed row`)
    if (normalized.some(prior => prior.caseId === row.caseId)) die(`${id}: duplicate case row ${row.caseId}`)
    let inputTokens = 0, outputTokens = 0, totalTokens = 0, providerElapsedMs = 0
    for (const wireId of row.wireIds) {
      if (!Number.isSafeInteger(wireId) || !calls.has(wireId) || seen.has(wireId)) die(`${id}: bad or duplicate row wire ID`)
      seen.add(wireId)
      const call = calls.get(wireId)
      inputTokens += call.usage.inputTokens
      outputTokens += call.usage.outputTokens
      totalTokens += call.usage.totalTokens
      providerElapsedMs += call.elapsedMs
    }
    if (number(row.tokens, `${id}.${row.caseId}.tokens`) !== totalTokens) die(`${id}: row token total differs from raw wire`)
    if (row.elapsedMs !== undefined && number(row.elapsedMs, `${id}.${row.caseId}.elapsedMs`) !== providerElapsedMs) die(`${id}: row provider time differs from raw wire`)
    const event = eventByArmCase.get(`${id}\u0000${row.caseId}`)
    if (!event) die(`${id}: no declared run event for ${row.caseId}`)
    if (event.label !== row.label) die(`${id}: event label differs from row label`)
    const route = event.route ?? row.route ?? {}
    const routeElapsedMs = route.elapsedMs === undefined ? null : number(route.elapsedMs, `${id}.${row.caseId}.route.elapsedMs`)
    const planned = plannedCases.get(row.caseId)
    if (!planned) die(`${id}: row case is absent from the frozen plan: ${row.caseId}`)
    const panel = row.panel ?? planned.panel ?? planned.split
    if (typeof panel !== "string" || !panel) die(`${id}: no declared panel for ${row.caseId}`)
    normalized.push({ caseId: row.caseId, panel, operator: row.operator, wireCalls: row.wireIds.length, inputTokens, outputTokens, totalTokens, providerElapsedMs, routeElapsedMs, endToEndMs: number(event.endToEndMs, `${id}.${row.caseId}.endToEndMs`), ...assessment(row), route: {
      selectedOperator: route.selectedOperator ?? row.operator,
      eligible: route.eligible ?? null,
      rule: route.rule ?? null,
    } })
  }
  if (normalized.length !== plannedCases.size || normalized.some(row => !plannedCases.has(row.caseId))) die(`${id}: rows do not cover the frozen case list exactly`)
  if (eventByArmCase.size !== rootPlan.cases.length * 2) die("run event count does not cover both frozen arms")
  if (seen.size !== calls.size) die(`${id}: unreported wire calls`)
  if (plan.maximumCalls !== undefined && calls.size > plan.maximumCalls) die(`${id}: call cap exceeded`)
  const totalTokens = [...calls.values()].reduce((sum, call) => sum + call.usage.totalTokens, 0)
  if (plan.maximumTokens !== undefined && totalTokens > plan.maximumTokens) die(`${id}: token cap exceeded`)
  const aggregate = rows => ({
    cases: rows.length,
    complete: rows.filter(row => row.complete).length,
    grounded: rows.filter(row => row.grounded).length,
    labelCorrect: rows.filter(row => row.labelCorrect).length,
    inputTokens: rows.reduce((sum, row) => sum + row.inputTokens, 0),
    outputTokens: rows.reduce((sum, row) => sum + row.outputTokens, 0),
    totalTokens: rows.reduce((sum, row) => sum + row.totalTokens, 0),
    providerElapsedMs: rows.reduce((sum, row) => sum + row.providerElapsedMs, 0),
    routeElapsedMs: rows.reduce((sum, row) => sum + (row.routeElapsedMs ?? 0), 0),
  })
  return { id, root: directory, plan, frozenCases: [...plannedCases.keys()].sort(), rows: normalized, calls: calls.size, rawWire: aggregate(normalized), failures: (await readdir(directory)).filter(name => name.startsWith("failure-")).sort() }
}

const paired = (baseline, routed) => {
  const byCase = arm => new Map(arm.rows.map(row => [row.caseId, row]))
  const left = byCase(baseline), right = byCase(routed)
  if (left.size !== right.size || [...left].some(([id]) => !right.has(id))) die("arm cohorts differ")
  const rows = [...left.keys()].sort().map(caseId => ({ caseId, baseline: left.get(caseId), routed: right.get(caseId) }))
  const difference = key => rows.reduce((sum, row) => sum + Number(row.routed[key]) - Number(row.baseline[key]), 0)
  const numeric = key => rows.reduce((sum, row) => sum + row.routed[key] - row.baseline[key], 0)
  const selected = Object.groupBy(rows, row => row.routed.route.selectedOperator ?? "UNREPORTED")
  const panels = Object.groupBy(rows, row => row.baseline.panel)
  if (rows.some(row => row.baseline.panel !== row.routed.panel)) die("arms disagree about a case panel")
  const panelSummary = Object.fromEntries(Object.entries(panels).map(([panel, part]) => [panel, {
    cases: part.length,
    baseline: {
      grounded: part.filter(row => row.baseline.grounded).length,
      labelCorrect: part.filter(row => row.baseline.labelCorrect).length,
      invalid: part.filter(row => !row.baseline.complete).length,
      calls: part.reduce((sum, row) => sum + row.baseline.wireCalls, 0),
      inputTokens: part.reduce((sum, row) => sum + row.baseline.inputTokens, 0),
      outputTokens: part.reduce((sum, row) => sum + row.baseline.outputTokens, 0),
      totalTokens: part.reduce((sum, row) => sum + row.baseline.totalTokens, 0),
      providerElapsedMs: part.reduce((sum, row) => sum + row.baseline.providerElapsedMs, 0),
    },
    routed: {
      grounded: part.filter(row => row.routed.grounded).length,
      labelCorrect: part.filter(row => row.routed.labelCorrect).length,
      invalid: part.filter(row => !row.routed.complete).length,
      calls: part.reduce((sum, row) => sum + row.routed.wireCalls, 0),
      inputTokens: part.reduce((sum, row) => sum + row.routed.inputTokens, 0),
      outputTokens: part.reduce((sum, row) => sum + row.routed.outputTokens, 0),
      totalTokens: part.reduce((sum, row) => sum + row.routed.totalTokens, 0),
      providerElapsedMs: part.reduce((sum, row) => sum + row.routed.providerElapsedMs, 0),
      routeElapsedMs: part.reduce((sum, row) => sum + (row.routed.routeElapsedMs ?? 0), 0),
    },
    tokenDifference: part.reduce((sum, row) => sum + row.routed.totalTokens - row.baseline.totalTokens, 0),
    groundedDifference: part.reduce((sum, row) => sum + Number(row.routed.grounded) - Number(row.baseline.grounded), 0),
    labelDifference: part.reduce((sum, row) => sum + Number(row.routed.labelCorrect) - Number(row.baseline.labelCorrect), 0),
    selectedOperator: Object.fromEntries(Object.entries(Object.groupBy(part, row => row.routed.route.selectedOperator ?? "UNREPORTED")).map(([operator, selected]) => [operator, selected.length])),
  }]))
  return {
    cases: rows.length,
    groundedDifference: difference("grounded"), labelDifference: difference("labelCorrect"),
    tokenDifference: numeric("totalTokens"), inputTokenDifference: numeric("inputTokens"), outputTokenDifference: numeric("outputTokens"),
    providerElapsedMsDifference: numeric("providerElapsedMs"), routeElapsedMs: rows.reduce((sum, row) => sum + (row.routed.routeElapsedMs ?? 0), 0),
    selectedOperator: Object.fromEntries(Object.entries(selected).map(([operator, part]) => [operator, {
      cases: part.length, grounded: part.filter(row => row.routed.grounded).length, tokens: part.reduce((sum, row) => sum + row.routed.totalTokens, 0),
    }])),
    degradedGroundedCases: rows.filter(row => row.baseline.grounded && !row.routed.grounded).map(row => row.caseId),
    improvedGroundedCases: rows.filter(row => !row.baseline.grounded && row.routed.grounded).map(row => row.caseId),
    panels: panelSummary,
    rows,
  }
}

export const audit = async rootArg => {
  const root = resolve(rootArg)
  const plan = await readJson(join(root, "plan.json"))
  if (plan.contract !== "hswm-live-routing-cost/v1") die("unsupported root contract")
  if (!Array.isArray(plan.cases) || plan.cases.length !== 30) die("root does not declare the fixed 30-case cohort")
  const panels = Object.groupBy(plan.cases, item => item.panel)
  if ((panels.primary?.length ?? 0) !== 24 || (panels.trigger?.length ?? 0) !== 6 || Object.keys(panels).length !== 2) die("root panel sizes differ from the fixed 24+6 selection")
  const caseSource = await readJson(join(root, "cases-source.json"))
  if (caseSource.contract !== "hswm-live-routing-cases/v1" || caseSource.sourceLockSha256 !== plan.caseSourceLockSha256) die("case source lock differs from root plan")
  if (!Array.isArray(caseSource.cases) || canonical(caseSource.cases) !== canonical(plan.cases)) die("case source bytes do not declare the same frozen cases")
  const expectedSelectionHash = plan.selectedCaseIdsSha256 ?? "0c3b19266285be33283e50abc9ed9aff5d4b1c97f81aefcbd4e495c7c28f14d5"
  const panelOf = value => typeof value === "string" ? value : value?.panel
  const selectedCaseIdsByPanel = Object.fromEntries(["primary", "trigger"].map(panel => [panel,
    plan.cases.filter(item => panelOf(caseSource.panelById?.[item.id]) === panel).map(item => item.id)]))
  const selectionHash = sha256(canonical(selectedCaseIdsByPanel))
  if (selectionHash !== expectedSelectionHash) die("frozen selected case IDs differ from the registered panel digest")
  for (const panel of ["primary", "trigger"]) {
    const frozen = selectedCaseIdsByPanel[panel]
    const planned = (panels[panel] ?? []).map(item => item.id)
    if (!Array.isArray(frozen) || frozen.length !== planned.length || new Set(frozen).size !== frozen.length || frozen.some(id => !planned.includes(id))) die(`root case selection differs for ${panel}`)
  }
  const rootAccess = await readJson(join(root, "access.json"))
  const armRecords = Array.isArray(plan.arms) ? plan.arms : Object.entries(plan.children ?? {}).map(([id, value]) => ({ id, ...value }))
  if (armRecords.length !== 2) die("expected exactly two declared arms")
  const events = await readJson(join(root, "run-events.json"))
  if (!Array.isArray(events.events)) die("missing run event array")
  const eventByArmCase = new Map()
  for (const event of events.events) {
    if (!event || typeof event.arm !== "string" || typeof event.caseId !== "string") die("malformed run event")
    const key = `${event.arm}\u0000${event.caseId}`
    if (eventByArmCase.has(key)) die(`duplicate run event ${key}`)
    eventByArmCase.set(key, event)
  }
  const arms = await Promise.all(armRecords.map(arm => auditArm(root, arm, plan, rootAccess, eventByArmCase)))
  const baseline = arms.find(arm => arm.id === "always_reasoned")
  const routed = arms.find(arm => arm.id === "fixed_router" || arm.id === "preexecution_router")
  if (!baseline || !routed) die("missing always_reasoned or fixed_router arm")
  if (baseline.rows.some(row => row.operator !== "reasoned")) die("baseline includes non-reasoned row")
  const markers = /\b(?:no|not|never|without|less|more|than|higher|lower|increase(?:d)?|decrease(?:d)?)\b/i
  for (const row of routed.rows) {
    const source = plan.cases.find(item => item.id === row.caseId)
    const wordCount = (source.question.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) ?? []).length
    const selectedOperator = wordCount <= 8 && !/\d/.test(source.question) && !markers.test(source.question) ? "direct" : "reasoned"
    if (row.operator !== selectedOperator || row.route.selectedOperator !== selectedOperator) die(`router operator differs from the frozen rule: ${row.caseId}`)
    if (row.route.eligible !== (selectedOperator === "direct")) die(`router eligibility differs from the frozen rule: ${row.caseId}`)
  }
  const totalCalls = arms.reduce((sum, arm) => sum + arm.calls, 0)
  const totalTokens = arms.reduce((sum, arm) => sum + arm.rawWire.totalTokens, 0)
  const maximumCalls = plan.maximumCalls ?? plan.maximumTotalCalls
  const maximumTokens = plan.maximumTokens ?? plan.maximumTotalTokens
  if (maximumCalls !== undefined && totalCalls > maximumCalls) die("root call cap exceeded")
  if (maximumTokens !== undefined && totalTokens > maximumTokens) die("root token cap exceeded")
  return {
    contract: "hswm-live-routing-cost-audit/v1",
    root, auditedAt: new Date().toISOString(),
    rootPlanSha256: sha256(await readFile(join(root, "plan.json"))),
    verifiedRawWire: true, arms: Object.fromEntries(arms.map(arm => [arm.id, { calls: arm.calls, rawWire: arm.rawWire, failures: arm.failures, rows: arm.rows }])),
    frozenSelection: { sourceLockSha256: caseSource.sourceLockSha256, selectedCaseIdsSha256: selectionHash, primaryCaseIds: selectedCaseIdsByPanel.primary, triggerCaseIds: selectedCaseIdsByPanel.trigger },
    paired: paired(baseline, routed), totalCalls, totalTokens, caps: { maximumCalls: maximumCalls ?? null, maximumTokens: maximumTokens ?? null },
    execution: { batchElapsedMs: number(events.elapsedMs, "run-events.elapsedMs"), eventCount: events.events.length },
    timingScope: "providerElapsedMs is summed HTTP request-to-response time recorded per raw response. routeElapsedMs and endToEndMs are runner-recorded per routed decision and per execution respectively. Batch wall time is recorded in run-events. Process startup, native store initialization, tokenizer and external evaluator time are not reconstructed unless separately recorded.",
    inference: "PAIRED_LIVE_SAME_MODEL_FROZEN_AUDIT; COST_AND_QUALITY_APPLY_ONLY_TO_DECLARED_CASES_AND_SAMPLING; NOT_W_LEARNING_OR_POPULATION_EFFICACY",
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [root, flag] = process.argv.slice(2)
  if (!root || root === "--help") {
    console.log("live-routing-cost-audit.mjs ROOT [--write]. Verifies raw wire usage, per-arm rows, routing decisions, paired quality/cost, and caps without model calls.")
  } else {
    const result = await audit(root)
    const text = JSON.stringify(result, null, 2) + "\n"
    if (flag === "--write") await writeFile(join(resolve(root), "audit-summary.json"), text, { flag: "wx", mode: 0o600 })
    else if (flag !== undefined) die("unknown option")
    process.stdout.write(text)
  }
}
