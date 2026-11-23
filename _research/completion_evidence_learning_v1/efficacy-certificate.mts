/** Fixed-sample paired comparison. Hoeffding (1963), Theorem 2, DOI 10.1080/01621459.1963.10500830. */
import { canonical, normal, sha256 } from "./domain.mts"
import { pairedQualityBound } from "./binomial-confidence.mts"

export const arms = ["parent", "observations", "learned", "removed", "restored"] as const
export type Arm = typeof arms[number]
export const baselines = Object.freeze(["parent", "observations"] as const)
export const stages = Object.freeze(["preparation", "acquisition", "candidateSearch", "training", "validation", "recovery"] as const)
type StageCosts = Readonly<Record<typeof stages[number], number | null>>

export interface EfficacyDesign {
  readonly contract: "hswm-paired-source-groups/v1"
  readonly phase: "DEVELOPMENT" | "CONFIRMATORY"
  readonly groups: readonly { readonly id: string; readonly cases: readonly { readonly id: string; readonly inputSha256: string }[] }[]
  /** Digests of reviewed claim and source inputs from the caller's known exposure inventory. */
  readonly knownExposureDigests: readonly string[]
  readonly familyAlpha: number
  /** This opt-in requires exactly one case per group and i.i.d. paired source groups. */
  readonly qualityMethod?: "HOEFFDING" | "PAIRED_BINOMIAL_IID"
  /** Fix one cost bound in the registered design before observing outcomes. */
  readonly costMethod?: "HOEFFDING" | "EMPIRICAL_BERNSTEIN"
  readonly noninferiorityMargin: number
  readonly minimumTokenReduction: number
  readonly maximumEvaluationTokensPerGroup: number
}

export interface EfficacyRow {
  readonly arm: Arm
  readonly caseId: string
  readonly inputSha256: string
  readonly outcome: "OBSERVED" | "FAILED" | "UNKNOWN"
  readonly correct: boolean | null
  readonly evaluationTokens: number | null
}

export interface EfficacyMeasurements {
  readonly designSha256: string
  readonly rows: readonly EfficacyRow[]
  readonly stageTokens: Readonly<Partial<Record<Arm, StageCosts>>>
}

const tokens = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0
const validId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 256
const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)
const ratio = (n: unknown): n is number => typeof n === "number" && n >= 0 && n < 1
export function claimSourceDigest(question: string, sourceSha256: string | null): string {
  const claim = normal(question).normalize("NFC")
  if (!claim || (sourceSha256 !== null && !digest(sourceSha256))) throw new Error("Invalid claim/source identity")
  return sha256(canonical({ contract: "hswm-claim-source-input/v1", claim, sourceSha256 }))
}
const mean = (values: readonly number[]): number => values.reduce((sum, n) => sum + n, 0) / values.length
const sum = (values: readonly number[]): number => {
  const total = values.reduce((acc, n) => acc + n, 0)
  if (!tokens(total)) throw new Error("Token total exceeds exact integer accounting")
  return total
}

function checkDesign(design: EfficacyDesign): Map<string, string> {
  if (design.contract !== "hswm-paired-source-groups/v1" ||
      (design.phase !== "DEVELOPMENT" && design.phase !== "CONFIRMATORY") ||
      !ratio(design.familyAlpha) || design.familyAlpha / (baselines.length * 2) === 0 || !ratio(design.noninferiorityMargin) ||
      !ratio(design.minimumTokenReduction) || !tokens(design.maximumEvaluationTokensPerGroup) ||
      design.maximumEvaluationTokensPerGroup === 0 || design.groups.length === 0) {
    throw new Error("Invalid fixed comparison design or limits")
  }
  if (!Array.isArray(design.knownExposureDigests) || !design.knownExposureDigests.every(digest)) {
    throw new Error("Missing or invalid known-exposure inventory")
  }
  if (design.qualityMethod !== undefined && design.qualityMethod !== "HOEFFDING" && design.qualityMethod !== "PAIRED_BINOMIAL_IID") {
    throw new Error("Unknown quality method")
  }
  if (design.qualityMethod === "PAIRED_BINOMIAL_IID" &&
      (design.familyAlpha / (baselines.length * 4) === 0 || design.groups.some(group => group.cases.length !== 1))) {
    throw new Error("Paired binomial quality requires one binary pair per source group and positive tail probability")
  }
  if (design.costMethod !== undefined && design.costMethod !== "HOEFFDING" && design.costMethod !== "EMPIRICAL_BERNSTEIN") {
    throw new Error("Unknown cost method")
  }
  if (design.costMethod === "EMPIRICAL_BERNSTEIN" && design.groups.length < 2) {
    throw new Error("Empirical Bernstein cost needs at least two independent paired source groups")
  }
  const exposed = new Set(design.knownExposureDigests)
  const groups = new Set<string>()
  const cases = new Map<string, string>()
  const inputs = new Set<string>()
  for (const group of design.groups) {
    if (!validId(group.id) || groups.has(group.id) || group.cases.length === 0) throw new Error("Duplicate, invalid or empty source group")
    groups.add(group.id)
    for (const { id, inputSha256 } of group.cases) {
      if (!validId(id) || cases.has(id)) throw new Error("Each case must belong to exactly one source group")
      if (!digest(inputSha256) || inputs.has(inputSha256)) throw new Error("Invalid or repeated claim/source input digest")
      if (design.phase === "CONFIRMATORY" && exposed.has(inputSha256)) throw new Error("Confirmation includes a known exposed input")
      inputs.add(inputSha256)
      cases.set(id, inputSha256)
    }
  }
  return cases
}

export interface LowerBound { readonly estimate: number; readonly lower: number }
const radius = (width: number, alpha: number, n: number): number => width * Math.sqrt(-Math.log(alpha) / (2 * n))
function lowerBound(values: readonly number[], minimum: number, maximum: number, alpha: number): LowerBound {
  const estimate = mean(values)
  return { estimate, lower: Math.max(minimum, estimate - radius(maximum - minimum, alpha, values.length)) }
}

const logTwoOver = (alpha: number): number => Math.log(2) - Math.log(alpha)
const empiricalBernsteinFloor = (width: number, alpha: number, n: number): number =>
  7 * width * logTwoOver(alpha) / (3 * (n - 1))

/** Maurer–Pontil (2009), Theorem 11, reflected and scaled to the cost interval. */
function empiricalBernsteinLowerBound(values: readonly number[], minimum: number, maximum: number, alpha: number) {
  const estimate = mean(values)
  const sampleVariance = values.reduce((sum, value) => sum + (value - estimate) ** 2, 0) / (values.length - 1)
  const errorRadius = Math.sqrt(2 * sampleVariance * logTwoOver(alpha) / values.length) +
    empiricalBernsteinFloor(maximum - minimum, alpha, values.length)
  return { estimate, lower: Math.max(minimum, estimate - errorRadius), sampleVariance, errorRadius }
}

/** Validate a design before running it and report the resolution of its fixed sample. */
export function describeEfficacyDesign(design: EfficacyDesign) {
  const cases = checkDesign(design)
  const groups = design.groups.length
  const alphaPerBound = design.familyAlpha / (baselines.length * 2)
  const qualityMethod = design.qualityMethod ?? "HOEFFDING"
  const quality = qualityMethod === "PAIRED_BINOMIAL_IID"
    ? { zeroDiscordanceQualityLower: pairedQualityBound(0, 0, groups, alphaPerBound).lower }
    : { qualityErrorRadius: radius(2, alphaPerBound, groups) }
  const costMethod = design.costMethod ?? "HOEFFDING"
  const width = (2 - design.minimumTokenReduction) * design.maximumEvaluationTokensPerGroup
  const variableTokenErrorRadius = costMethod === "HOEFFDING" ? radius(width, alphaPerBound, groups) : null
  const minimumVariableTokenErrorRadius = variableTokenErrorRadius ?? empiricalBernsteinFloor(width, alphaPerBound, groups)
  return { phase: design.phase, groups, cases: cases.size, alphaPerBound, qualityMethod, ...quality,
    costMethod, variableTokenErrorRadius, minimumVariableTokenErrorRadius }
}

/** The pin must be taken before outcomes. Group independence and native W lineage are external evidence. */
export function assessEfficacy(design: EfficacyDesign, pinnedDigest: string, measured: EfficacyMeasurements) {
  if (!digest(pinnedDigest) || measured.designSha256 !== pinnedDigest) {
    throw new Error("Results do not bind the fixed design")
  }
  const cases = checkDesign(design)
  const keyed = new Map<Arm, Map<string, EfficacyRow>>(arms.map(arm => [arm, new Map()]))
  for (const row of measured.rows) {
    const index = keyed.get(row.arm)
    if (!index || !cases.has(row.caseId) || index.has(row.caseId)) throw new Error("Unexpected or duplicate case/arm")
    if (row.inputSha256 !== cases.get(row.caseId)) throw new Error("Observed case input differs from the preregistered case")
    if ((row.outcome === "OBSERVED" ? typeof row.correct !== "boolean"
      : row.outcome === "FAILED" ? row.correct !== false
      : row.outcome !== "UNKNOWN" || row.correct !== null) ||
      (row.evaluationTokens !== null && !tokens(row.evaluationTokens))) {
      throw new Error("Invalid outcome or token observation")
    }
    index.set(row.caseId, row)
  }

  const counts = arms.map(arm => {
    const rows = [...(keyed.get(arm)?.values() ?? [])]
    return { arm, expected: cases.size, missing: cases.size - rows.length,
      failed: rows.filter(row => row.outcome === "FAILED").length,
      unknown: rows.filter(row => row.outcome === "UNKNOWN" || row.evaluationTokens === null).length }
  })
  const missingCosts: string[] = []
  const overhead = new Map<Arm, number>()
  for (const arm of arms) {
    const observed = stages.map(stage => {
      const value = measured.stageTokens[arm]?.[stage]
      if (value === null || value === undefined) missingCosts.push(`${arm}:${stage}`)
      else if (!tokens(value)) throw new Error(`Invalid token accounting for ${arm}:${stage}`)
      return value
    })
    if (observed.every(tokens)) overhead.set(arm, sum(observed))
  }

  const measuredGroups = design.groups.map(group => ({
    outcomes: new Map(arms.map(arm => {
      const rows = group.cases.map(({ id }) => keyed.get(arm)?.get(id))
      const presentTokens = rows.flatMap(row => tokens(row?.evaluationTokens) ? [row.evaluationTokens] : [])
      const total = sum(presentTokens)
      if (total > design.maximumEvaluationTokensPerGroup) throw new Error(`Declared token budget exceeded for ${group.id}/${arm}`)
      if (presentTokens.length !== rows.length || rows.some(row => !row || row.correct === null)) return [arm, null] as const
      return [arm, { quality: mean(rows.map(row => Number(row?.correct))), tokens: total }] as const
    }))
  }))
  const n = design.groups.length
  const info = { plannedGroups: n, cases: cases.size, counts, missingCosts, designSha256: pinnedDigest }
  if (counts.some(row => row.missing || row.unknown) || missingCosts.length) {
    return { ...info, status: "INCOMPLETE" as const, comparisons: [] }
  }
  const armTotals = arms.map(arm => {
    const outcomes = measuredGroups.map(group => group.outcomes.get(arm))
    const stageTokens = overhead.get(arm)
    if (stageTokens === undefined || !outcomes.every(outcome => !!outcome)) throw new Error("Missing complete arm accounting")
    const evaluationTokens = sum(outcomes.map(outcome => outcome.tokens))
    return { arm, groupAccuracy: mean(outcomes.map(outcome => outcome.quality)), evaluationTokens,
      stageTokens, totalTokens: sum([evaluationTokens, stageTokens]) }
  })
  // The two primary contrasts each test quality and cost. The auxiliary arms are reported as controls.
  const alpha = design.familyAlpha / (baselines.length * 2)
  const retainedFraction = 1 - design.minimumTokenReduction
  const cap = design.maximumEvaluationTokensPerGroup
  const qualityMethod = design.qualityMethod ?? "HOEFFDING"
  const costMethod = design.costMethod ?? "HOEFFDING"
  const comparisons = baselines.map(baseline => {
    const qualityDifferences: number[] = []
    const savings: number[] = []
    for (const { outcomes } of measuredGroups) {
      const reference = outcomes.get(baseline)
      const treatment = outcomes.get("learned")
      if (!reference || !treatment) throw new Error("Comparison is missing a measured group")
      qualityDifferences.push(treatment.quality - reference.quality)
      savings.push(retainedFraction * reference.tokens - treatment.tokens)
    }
    const baseOverhead = overhead.get(baseline)
    const learnedOverhead = overhead.get("learned")
    if (baseOverhead === undefined || learnedOverhead === undefined) throw new Error("Missing fixed token accounting")
    const overheadPerGroup = (retainedFraction * baseOverhead - learnedOverhead) / n
    const quality = qualityMethod === "PAIRED_BINOMIAL_IID"
      ? pairedQualityBound(qualityDifferences.filter(value => value === 1).length,
        qualityDifferences.filter(value => value === -1).length, n, alpha)
      : lowerBound(qualityDifferences, -1, 1, alpha)
    const variable = costMethod === "EMPIRICAL_BERNSTEIN"
      ? empiricalBernsteinLowerBound(savings, -cap, retainedFraction * cap, alpha)
      : lowerBound(savings, -cap, retainedFraction * cap, alpha)
    const cost = { ...variable, estimate: variable.estimate + overheadPerGroup, lower: variable.lower + overheadPerGroup }
    return { baseline, quality, cost, qualityMet: quality.lower > -design.noninferiorityMargin, costMet: cost.lower > 0 }
  })
  const met = comparisons.every(pair => pair.qualityMet && pair.costMet)
  return { ...info, alphaPerBound: alpha, qualityMethod, costMethod, armTotals, comparisons,
    status: design.phase === "DEVELOPMENT" ? "DEVELOPMENT_ONLY" as const
      : met ? "BOUNDS_MEET_DECLARED_TARGETS" as const : "TARGETS_NOT_ESTABLISHED" as const,
    inferenceAssumptions: qualityMethod === "PAIRED_BINOMIAL_IID"
      ? "IID_PAIRED_SOURCE_GROUPS; FIXED_EXPERIENCE; CALLER_EXPOSURE_INVENTORY; TOKEN_COST_ONLY"
      : "INDEPENDENT_SOURCE_GROUPS; FIXED_EXPERIENCE; CALLER_EXPOSURE_INVENTORY; TOKEN_COST_ONLY" }
}

/** Descriptive thresholds on the observed cohort. The caller separately verifies census coverage. */
export function describeObservedThresholds(design: EfficacyDesign, outcome: ReturnType<typeof assessEfficacy>) {
  const { designSha256, counts, missingCosts } = outcome
  if (outcome.status === "INCOMPLETE") {
    return { status: "INCOMPLETE" as const, designSha256, counts, missingCosts, comparisons: [] }
  }
  const totals = new Map(outcome.armTotals.map(row => [row.arm, row.totalTokens]))
  const learned = totals.get("learned")!
  const comparisons = outcome.comparisons.map(({ baseline, quality }) => {
    const reference = totals.get(baseline)!
    const totalTokenReduction = reference > 0 ? (reference - learned) / reference : null
    return { baseline, qualityDifference: quality.estimate, totalTokenReduction,
      qualityMet: quality.estimate > -design.noninferiorityMargin,
      costMet: totalTokenReduction !== null && totalTokenReduction > design.minimumTokenReduction }
  })
  return { designSha256, counts, missingCosts, comparisons, armTotals: outcome.armTotals,
    status: comparisons.every(pair => pair.qualityMet && pair.costMet)
      ? "OBSERVED_THRESHOLDS_MET" as const : "OBSERVED_THRESHOLDS_MISSED" as const }
}
