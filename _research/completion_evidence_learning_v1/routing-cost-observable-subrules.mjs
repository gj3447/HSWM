/** Historical finite replay of rules that do not inspect the response before choosing. */
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
const panels = ["primary", "trigger"]
const maximumOriginalWords = 8
const markers = /\b(?:no|not|never|without|less|more|than|higher|lower|increase(?:d)?|decrease(?:d)?)\b/i
const require = (condition, detail) => { if (!condition) throw new Error(detail) }

export function beforeDispatchFeatures(question) {
  require(typeof question === "string" && question.trim().length > 0, "Expected the original nonempty question")
  const wordCount = (question.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) ?? []).length
  const hasDigit = /\d/.test(question), hasMarker = markers.test(question)
  return { wordCount, hasDigit, hasMarker, eligible: wordCount <= maximumOriginalWords && !hasDigit && !hasMarker }
}

function pairedCases(cases, rows) {
  require(Array.isArray(cases) && Array.isArray(rows) && cases.length > 0 && cases.length === rows.length &&
    new Set(cases.map(item => item.id)).size === cases.length && new Set(rows.map(item => item.caseId)).size === rows.length,
  "Expected every original case and paired observation exactly once")
  const byId = new Map(rows.map(row => [row.caseId, row]))
  return cases.map(item => {
    const pair = byId.get(item.id)
    const features = beforeDispatchFeatures(item.question)
    require(pair && panels.includes(item.panel) && [pair.baseline, pair.routed].every(observation =>
      observation && (observation.panel === undefined || observation.panel === item.panel) &&
      Number.isSafeInteger(observation.totalTokens) && observation.totalTokens > 0 &&
      typeof observation.grounded === "boolean" && typeof observation.labelCorrect === "boolean" && observation.wireCalls === 2),
    "Pair differs from the original panel or complete measured calls")
    require(pair.baseline.operator === "reasoned" && pair.routed.operator === (features.eligible ? "direct" : "reasoned"),
      "Observed operators differ from the original pre-dispatch rule")
    return { id: item.id, panel: item.panel, features, baseline: pair.baseline, routed: pair.routed }
  })
}

function evaluate(pairs, selectRecordedRouter) {
  const result = Object.fromEntries(panels.map(panel => [panel, { cases: 0, direct: 0, tokens: 0, grounded: 0, labelCorrect: 0 }]))
  for (const pair of pairs) {
    const observed = selectRecordedRouter(pair) ? pair.routed : pair.baseline
    const total = result[pair.panel]
    total.cases++
    total.direct += Number(observed.operator === "direct")
    total.tokens += observed.totalTokens
    total.grounded += Number(observed.grounded)
    total.labelCorrect += Number(observed.labelCorrect)
  }
  return result
}

function report(rule, result, baseline) {
  const preservesBothQualityCounts = panels.every(panel =>
    result[panel].grounded >= baseline[panel].grounded && result[panel].labelCorrect >= baseline[panel].labelCorrect)
  const byPanel = Object.fromEntries(panels.map(panel => [panel, { ...result[panel],
    tokensSaved: baseline[panel].tokens - result[panel].tokens,
    groundedDelta: result[panel].grounded - baseline[panel].grounded,
    labelDelta: result[panel].labelCorrect - baseline[panel].labelCorrect }]))
  return { ...rule, preservesBothQualityCounts, panels: byPanel }
}

const minimumFor = (qualified, first, second) => qualified.reduce((best, candidate) =>
  candidate.panels[first].tokens < best.panels[first].tokens ||
    candidate.panels[first].tokens === best.panels[first].tokens && candidate.panels[second].tokens < best.panels[second].tokens
    ? candidate : best)

function enumerateClassPolicies(pairs, counts, baseline) {
  // One assignment per observable class. A choice is shared across panels
  // and keeps the exact baseline response when the direct path is not used.
  const classPolicies = []
  for (let mask = 0; mask < 2 ** counts.length; mask++) {
    const directWordCounts = counts.filter((_, index) => (mask & (1 << index)) !== 0)
    const enabled = new Set(directWordCounts)
    classPolicies.push(report({ directWordCounts }, evaluate(pairs,
      pair => pair.features.eligible && enabled.has(pair.features.wordCount)), baseline))
  }
  return classPolicies
}

export function observedRoutingSubruleEnvelope(cases, rows) {
  const pairs = pairedCases(cases, rows)
  require(panels.every(panel => pairs.some(pair => pair.panel === panel)), "Both original panels are required")
  const baseline = evaluate(pairs, () => false)
  const actualRouter = report({}, evaluate(pairs, () => true), baseline)
  const counts = [...new Set(pairs.filter(pair => pair.features.eligible).map(pair => pair.features.wordCount))].sort((a, b) => a - b)
  const classPolicies = enumerateClassPolicies(pairs, counts, baseline)
  const thresholds = Array.from({ length: maximumOriginalWords + 1 }, (_, maximumWords) =>
    report({ maximumWords }, evaluate(pairs, pair => pair.features.eligible && pair.features.wordCount <= maximumWords), baseline))
  const qualified = classPolicies.filter(policy => policy.preservesBothQualityCounts)
  return { status: "OBSERVED_PRE_DISPATCH_SUBRULE_ENVELOPE", cases: pairs.length,
    baseline, actualRouter, eligibleWordCounts: counts, thresholds,
    testedClassPolicies: classPolicies.length, qualityPreservingClassPolicies: qualified.length,
    bestForPrimary: minimumFor(qualified, "primary", "trigger"),
    bestForTrigger: minimumFor(qualified, "trigger", "primary"),
    classEffects: classPolicies.filter(policy => policy.directWordCounts.length === 1),
    inference: "EXPOSED_FINITE_COHORT_WITH_ONE_STORED_RESULT_PER_ARM; NO_DEPLOYMENT_OR_CAUSAL_CLAIM" }
}

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex")
const normalized = value => value.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase()

/** Keep cases sharing an original document, claim, or exact normalized input in one fold. */
function sourceGroups(cases) {
  const roots = cases.map((_, index) => index)
  const owners = new Map()
  const root = index => {
    while (roots[index] !== index) index = roots[index]
    return index
  }
  for (const [index, item] of cases.entries()) {
    require(typeof item.group === "string" && item.group.length > 0,
      "Paired transfer requires each original source group")
    const tags = [["group", item.group], ["claim", item.claimId], ["document", item.documentId],
      ["question", sha256(normalized(item.question))]]
    if (Array.isArray(item.sentences) && item.sentences.length > 0 && item.sentences.every(line => typeof line === "string")) {
      tags.push(["abstract", sha256(normalized(item.sentences.join("\n")))])
    }
    for (const [type, value] of tags) {
      if (typeof value !== "string" && !Number.isSafeInteger(value)) continue
      const tag = JSON.stringify([type, String(value)])
      if (owners.has(tag)) roots[root(index)] = root(owners.get(tag))
      else owners.set(tag, index)
    }
  }
  return new Map(cases.map((item, index) => [item.id, root(index)]))
}

const totalTokens = policy => panels.reduce((sum, panel) => sum + policy.panels[panel].tokens, 0)
const supportOf = (training, groups) => {
  const support = new Map()
  for (const row of training) {
    if (!row.features.eligible) continue
    const units = support.get(row.features.wordCount) ?? new Set()
    units.add(groups.get(row.id))
    support.set(row.features.wordCount, units)
  }
  return [...support].sort(([a], [b]) => a - b)
    .map(([wordCount, units]) => ({ wordCount, groups: units.size }))
}

function fitClassPolicy(training, groups, minimumSupport) {
  const support = supportOf(training, groups)
  const counts = support.filter(row => row.groups >= minimumSupport).map(row => row.wordCount)
  const baseline = evaluate(training, () => false)
  const eligible = enumerateClassPolicies(training, counts, baseline).filter(policy => policy.preservesBothQualityCounts)
  const policy = eligible.reduce((best, candidate) => {
    const delta = totalTokens(candidate) - totalTokens(best)
    return delta < 0 || (delta === 0 && candidate.directWordCounts.length < best.directWordCounts.length) ? candidate : best
  })
  return { directWordCounts: policy.directWordCounts, support, trainingTokensSaved: totalTokens({ panels: baseline }) - totalTokens(policy) }
}

function heldScenario(pairs, groups, splits, minimumSupport) {
  const assignments = new Map()
  const folds = splits.map(({ id, test }) => {
    const heldGroups = new Set(test.map(pair => groups.get(pair.id)))
    const training = pairs.filter(pair => !heldGroups.has(groups.get(pair.id)))
    const policy = fitClassPolicy(training, groups, minimumSupport)
    const selected = test.filter(row => row.features.eligible && policy.directWordCounts.includes(row.features.wordCount))
    for (const row of test) {
      require(!assignments.has(row.id), "Duplicate evaluation assignment")
      assignments.set(row.id, selected.includes(row))
    }
    return { id, trainingCases: training.length, heldCases: test.length, heldGroups: heldGroups.size,
      ...policy, heldDirectCases: selected.map(row => row.id) }
  })
  require(assignments.size === pairs.length, "Every observed case must have one held-out assignment")
  const baseline = evaluate(pairs, () => false)
  return { minimumSupport, folds,
    result: report({}, evaluate(pairs, row => assignments.get(row.id)), baseline),
    directCases: [...assignments].filter(([, enabled]) => enabled).map(([id]) => id) }
}

export function observedRoutingTransferSensitivity(cases, rows) {
  const pairs = pairedCases(cases, rows)
  require(panels.every(panel => pairs.some(pair => pair.panel === panel)), "Both original panels are required")
  const groups = sourceGroups(cases)
  const exactGroups = new Map()
  for (const pair of pairs) {
    const group = groups.get(pair.id)
    const current = exactGroups.get(group) ?? []
    current.push(pair)
    exactGroups.set(group, current)
  }
  const sourceSplits = [...exactGroups.values()].map((test, i) => ({ id: i, test }))
  const panelSplits = panels.map(panel => ({ id: panel, test: pairs.filter(row => row.panel === panel) }))
  const baseline = evaluate(pairs, () => false)
  const fittedInSample = fitClassPolicy(pairs, groups, 1)
  return { status: "HISTORICAL_ROUTING_TRANSFER_SENSITIVITY", cases: pairs.length, sourceGroups: sourceSplits.length,
    switchedCases: pairs.filter(row => row.features.eligible).length, newProviderCalls: 0,
    baseline, originalRouter: report({}, evaluate(pairs, () => true), baseline),
    retrospectiveFit: { ...fittedInSample,
      observed: report({}, evaluate(pairs, row => row.features.eligible &&
        fittedInSample.directWordCounts.includes(row.features.wordCount)), baseline) },
    byHeldSourceGroup: [1, 2, 3].map(minimumSupport => heldScenario(pairs, groups, sourceSplits, minimumSupport)),
    byHeldPanel: heldScenario(pairs, groups, panelSplits, 1),
    inference: "OUT_OF_FOLD_ON_EXPOSED_SINGLE_DRAW_PAIRS; NOT_EXTERNAL_HOLDOUT_OR_DEPLOYMENT_EVIDENCE" }
}

function readPinned(path, pin) {
  const data = readFileSync(path)
  require(/^[a-f0-9]{64}$/u.test(pin) && sha256(data) === pin, "Input bytes differ from the pinned archive")
  return JSON.parse(data.toString("utf8"))
}

if (import.meta.main) {
  try {
    const [planPath, planSha256, joinedPath, joinedSha256, extra] = process.argv.slice(2)
    require(planPath && planSha256 && joinedPath && joinedSha256 && extra === undefined,
      "Usage: node routing-cost-observable-subrules.mjs PLAN PLAN_SHA256 JOINED_AUDIT JOINED_SHA256")
    const plan = readPinned(planPath, planSha256)
    const archive = readPinned(joinedPath, joinedSha256)
    require(archive.status === "VERIFIED_JOINED_ROUTING_COST" && archive.original_plan_sha256 === planSha256,
      "Joined audit differs from the original study")
    const rows = archive.paired.rows
    const tokens = rows.reduce((sum, row) => sum + row.baseline.totalTokens + row.routed.totalTokens, 0)
    const calls = rows.reduce((sum, row) => sum + row.baseline.wireCalls + row.routed.wireCalls, 0)
    require(tokens === archive.totalTokens && calls === archive.totalCalls, "Archived accounting does not cover the paired observations")
    process.stdout.write(JSON.stringify({ planSha256, joinedSha256, auditedCalls: calls, auditedTokens: tokens,
      ...observedRoutingTransferSensitivity(plan.cases, rows) }) + "\n")
  } catch (error) {
    process.stderr.write(error.message + "\n")
    process.exitCode = 2
  }
}
