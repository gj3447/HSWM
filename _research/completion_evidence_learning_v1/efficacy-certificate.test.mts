import assert from "node:assert/strict"
import { test } from "node:test"
import { arms, assessEfficacy, claimSourceDigest, describeEfficacyDesign, describeObservedThresholds,
  type EfficacyDesign, type EfficacyMeasurements } from "./efficacy-certificate.mts"

const digest = "a".repeat(64)
const design: EfficacyDesign = {
  contract: "hswm-paired-source-groups/v1", phase: "CONFIRMATORY",
  groups: Array.from({ length: 48 }, (_, i) => ({ id: `source-${i}`, cases: [{ id: `case-${i}`, inputSha256: claimSourceDigest(`case-${i}`, null) }] })),
  knownExposureDigests: [claimSourceDigest("previous claim", null)],
  familyAlpha: 0.05, noninferiorityMargin: 0.1, minimumTokenReduction: 0.1,
  maximumEvaluationTokensPerGroup: 1000,
}
const zeroCosts = { preparation: 0, acquisition: 0, candidateSearch: 0, training: 0, validation: 0, recovery: 0 }
function measured(learningTokens: number | null = 0): EfficacyMeasurements {
  return { designSha256: digest,
    stageTokens: Object.fromEntries(arms.map(arm => [arm, { ...zeroCosts, training: arm === "learned" ? learningTokens : 0 }])),
    rows: design.groups.flatMap(group => arms.map(arm => ({ arm, caseId: group.cases[0]!.id, inputSha256: group.cases[0]!.inputSha256, outcome: "OBSERVED" as const,
      correct: arm === "learned" || arm === "restored", evaluationTokens: arm === "learned" || arm === "restored" ? 10 : 1000 }))) }
}

test("fixed groups and four one-sided bounds require quality and total token reduction against both controls", () => {
  const result = assessEfficacy(design, digest, measured())
  assert.equal(result.status, "BOUNDS_MEET_DECLARED_TARGETS")
  assert.equal(result.plannedGroups, 48)
  const contrast = result.comparisons[0]!
  const radius = Math.sqrt(Math.log(80) / 96)
  assert.ok(Math.abs(contrast.quality.lower - (1 - 2 * radius)) < 1e-12)
  assert.ok(Math.abs(contrast.cost.lower - (890 - 1900 * radius)) < 1e-9)
  const expensive = assessEfficacy(design, digest, measured(50_000))
  assert.equal(expensive.status, "TARGETS_NOT_ESTABLISHED")
  assert.ok(expensive.comparisons.every(pair => pair.qualityMet && !pair.costMet))
  assert.equal(expensive.armTotals?.find(row => row.arm === "learned")?.totalTokens, 50_480)
  assert.equal(expensive.armTotals?.find(row => row.arm === "restored")?.groupAccuracy, 1)
  const dev = assessEfficacy({ ...design, phase: "DEVELOPMENT" }, digest, measured())
  assert.equal(dev.status, "DEVELOPMENT_ONLY")
})

test("parent gains are insufficient when observations-only performs equally well", () => {
  const input = measured()
  const rows = input.rows.map(row => row.arm === "observations" ? { ...row, correct: true } : row)
  const result = assessEfficacy(design, digest, { ...input, rows })
  assert.equal(result.status, "TARGETS_NOT_ESTABLISHED")
  assert.equal(result.comparisons[0]?.qualityMet, true)
  assert.equal(result.comparisons[1]?.qualityMet, false)
})

test("missing outcomes and unmeasured stages prevent scoring without assigning zeros", () => {
  const input = measured(null)
  const result = assessEfficacy(design, digest, { ...input, rows: input.rows.slice(1) })
  assert.equal(result.status, "INCOMPLETE")
  assert.deepEqual(result.missingCosts, ["learned:training"])
  assert.equal(result.counts.find(row => row.arm === "parent")?.missing, 1)
  assert.deepEqual(result.comparisons, [])
  const unknown = measured()
  const row = unknown.rows[0]!
  const incomplete = assessEfficacy(design, digest, { ...unknown,
    rows: [{ ...row, outcome: "UNKNOWN", correct: null, evaluationTokens: null }, ...unknown.rows.slice(1)] })
  assert.equal(incomplete.status, "INCOMPLETE")
  assert.equal(incomplete.counts[0]?.unknown, 1)
})

test("rejects reassigning a case, changed design identifiers, duplicate rows and exceeded budgets", () => {
  const input = measured()
  assert.throws(() => assessEfficacy(design, "b".repeat(64), input), /bind the fixed design/)
  const original = design.groups[0]!.cases[0]!
  assert.throws(() => assessEfficacy({ ...design, groups: [...design.groups, { id: "also-case-0", cases: [original] }] }, digest, input), /exactly one source group/)
  assert.throws(() => assessEfficacy(design, digest, { ...input, rows: [...input.rows, input.rows[0]!] }), /duplicate case\/arm/)
  assert.throws(() => assessEfficacy({ ...design, maximumEvaluationTokensPerGroup: 999 }, digest, input), /token budget exceeded/)
  assert.throws(() => assessEfficacy({ ...design, knownExposureDigests: [original.inputSha256] }, digest, input), /known exposed input/)
  assert.throws(() => assessEfficacy(design, digest, { ...input, rows: [
    { ...input.rows[0]!, inputSha256: claimSourceDigest("other claim", null) }, ...input.rows.slice(1)
  ] }), /preregistered case/)
  assert.equal(claimSourceDigest(" same\n claim ", digest), claimSourceDigest("same claim", digest))
  assert.notEqual(claimSourceDigest("same claim", digest), claimSourceDigest("same claim", "b".repeat(64)))
})

test("paired binary planning and assessment use the declared optional method", () => {
  const exact = { ...design, qualityMethod: "PAIRED_BINOMIAL_IID" } as const
  const preview = describeEfficacyDesign(exact)
  assert.equal(preview.qualityMethod, "PAIRED_BINOMIAL_IID")
  assert.ok(Math.abs((preview.zeroDiscordanceQualityLower ?? 0) - (0.00625 ** (1 / 48) - 1)) < 1e-14)
  const result = assessEfficacy(exact, digest, measured())
  assert.equal(result.status, "BOUNDS_MEET_DECLARED_TARGETS")
  const compared = result.comparisons[0]!
  assert.ok("gainCount" in compared.quality)
  assert.equal(compared.quality.gainCount, 48)
  assert.deepEqual(compared.cost, assessEfficacy(design, digest, measured()).comparisons[0]!.cost)
  const extra = { id: "extra", inputSha256: claimSourceDigest("extra", null) }
  const first = exact.groups[0]!
  assert.throws(() => describeEfficacyDesign({ ...exact, groups: [{ ...first, cases: [...first.cases, extra] }, ...exact.groups.slice(1)] }),
    /one binary pair/)
})

test("a fixed empirical Bernstein design uses sample variance and all measured costs", () => {
  const varianceDesign = { ...design, costMethod: "EMPIRICAL_BERNSTEIN" } as const
  const preview = describeEfficacyDesign(varianceDesign)
  assert.equal(preview.variableTokenErrorRadius, null)
  const n = design.groups.length
  const floor = 7 * 1900 * Math.log(160) / (3 * (n - 1))
  assert.ok(Math.abs(preview.minimumVariableTokenErrorRadius - floor) < 1e-10)
  const constant = assessEfficacy(varianceDesign, digest, measured())
  assert.ok(constant.status !== "INCOMPLETE")
  assert.equal(constant.costMethod, "EMPIRICAL_BERNSTEIN")
  const zeroVariance = constant.comparisons[0]!.cost
  assert.ok("sampleVariance" in zeroVariance)
  assert.equal(zeroVariance.sampleVariance, 0)
  assert.ok(Math.abs(zeroVariance.lower - (890 - floor)) < 1e-10)

  const input = measured()
  const rows = input.rows.map(row => row.arm === "learned" && Number(row.caseId.slice(5)) % 2 === 0
    ? { ...row, evaluationTokens: 60 } : row)
  const varied = assessEfficacy(varianceDesign, digest, { ...input, rows })
  const cost = varied.comparisons[0]!.cost
  assert.ok("sampleVariance" in cost && typeof cost.sampleVariance === "number")
  const expectedVariance = 625 * n / (n - 1)
  assert.equal(cost.estimate, 865)
  assert.ok(Math.abs(cost.sampleVariance - expectedVariance) < 1e-10)
  assert.ok(Math.abs(cost.lower - (865 - floor - Math.sqrt(2 * expectedVariance * Math.log(160) / n))) < 1e-10)
  const charged = assessEfficacy(varianceDesign, digest, measured(50_000))
  assert.equal(charged.status, "TARGETS_NOT_ESTABLISHED")
  assert.ok(charged.comparisons.every(pair => pair.qualityMet && !pair.costMet))
  assert.throws(() => describeEfficacyDesign({ ...varianceDesign, groups: design.groups.slice(0, 1) }), /at least two independent paired source groups/)
})

test("observed cohort thresholds retain exact boundaries, total costs and missing observations", () => {
  const fixed = { ...design, groups: design.groups.slice(0, 20), noninferiorityMargin: 0.05 }
  const groupIds = new Set(fixed.groups.flatMap(group => group.cases.map(item => item.id)))
  const observation = measured()
  const rows = observation.rows.filter(row => groupIds.has(row.caseId))
    .map(row => ({ ...row, correct: true, evaluationTokens: row.arm === "learned" ? 80 : 100 }))
  const assess = (report: EfficacyMeasurements) => assessEfficacy(fixed, digest, report)
  const summarize = (report: EfficacyMeasurements) => describeObservedThresholds(fixed, assess(report))
  const complete = { ...observation, rows }
  const direct = summarize(complete)
  assert.equal(assess(complete).status, "TARGETS_NOT_ESTABLISHED")
  assert.equal(direct.status, "OBSERVED_THRESHOLDS_MET")
  assert.ok(direct.comparisons.every(pair => pair.qualityDifference === 0 && pair.totalTokenReduction === 0.2))

  const atMargins = summarize({ ...complete, rows: rows.map(row => row.arm === "learned"
    ? { ...row, correct: row.caseId !== "case-0", evaluationTokens: 90 } : row) })
  assert.equal(atMargins.status, "OBSERVED_THRESHOLDS_MISSED")
  assert.ok(atMargins.comparisons.every(pair => pair.qualityDifference === -0.05 && pair.totalTokenReduction === 0.1 &&
    !pair.qualityMet && !pair.costMet))
  const charged = summarize({ ...complete, stageTokens: { ...complete.stageTokens,
    learned: { ...zeroCosts, acquisition: 500 } } })
  assert.ok(charged.comparisons.every(pair => pair.qualityMet && pair.totalTokenReduction === -0.05 && !pair.costMet))
  const unknown = summarize({ ...complete, rows: rows.slice(1), stageTokens: { ...complete.stageTokens,
    learned: { ...zeroCosts, validation: null } } })
  assert.equal(unknown.status, "INCOMPLETE")
  assert.deepEqual(unknown.missingCosts, ["learned:validation"])
  assert.equal(unknown.counts[0]?.missing, 1)
  assert.deepEqual(unknown.comparisons, [])
})
