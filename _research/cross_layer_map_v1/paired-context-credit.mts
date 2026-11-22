/** Exact effects for a complete paired two-rule study on one frozen native snapshot. */
import { canonicalAtomV2KeyId, type CanonicalAtomV2Key } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-schema.js"
import { contextHash } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"

export const interventionArms = ["base", "a", "b", "both"] as const
export type InterventionArm = typeof interventionArms[number]
type Partition = "TRAIN" | "AUDIT"
type Values = Readonly<Record<InterventionArm, number>>
export interface PairedContextCreditPlan {
  readonly stateRevision: number
  readonly commonRoots: readonly CanonicalAtomV2Key[]
  readonly factors: readonly [CanonicalAtomV2Key, CanonicalAtomV2Key]
  readonly cases: readonly { readonly id: string; readonly group: string; readonly partition: Partition
    readonly sourceSha256: string; readonly eventSha256: string }[]
}
export interface PairedContextObservation {
  readonly caseId: string
  readonly arm: InterventionArm
  readonly stateRevision: number
  readonly eventSha256: string
  readonly sourceSha256: string
  readonly roots: readonly CanonicalAtomV2Key[]
  readonly traceSha256: string | null
  readonly prediction: "0" | "1" | null
  readonly exit: 0 | 1 | null
  readonly bodyBytes: number | null
}
const need = (ok: boolean, reason: string): void => { if (!ok) throw new Error(reason) }
const digest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)
const keyList = (keys: readonly CanonicalAtomV2Key[]) => keys.map(canonicalAtomV2KeyId)
const sameKeys = (a: readonly CanonicalAtomV2Key[], b: readonly CanonicalAtomV2Key[]) =>
  JSON.stringify(keyList(a)) === JSON.stringify(keyList(b))

export function interventionRoots(plan: Pick<PairedContextCreditPlan, "commonRoots" | "factors">, arm: InterventionArm) {
  const [a, b] = plan.factors
  const additions = { base: [], a: [a], b: [b], both: [a, b] }[arm]
  return [...plan.commonRoots, ...additions]
}

function decompose(values: Values) {
  const a = values.a - values.base
  const b = values.b - values.base
  const interaction = values.both - values.a - values.b + values.base
  const whole = values.both - values.base
  // Average the two addition orders. The pair interaction is shared once.
  const allocated = { a: a + interaction / 2, b: b + interaction / 2 }
  need(a + b + interaction === whole && allocated.a + allocated.b === whole, "Conservation of the measured effect failed")
  return { values, isolated: { a, b }, interaction, whole, allocated }
}

/** Fails closed on substituted interventions and keeps missing observations unscored. */
export function assessPairedContextCredit(plan: PairedContextCreditPlan, sealedPlanSha256: string,
  observations: readonly PairedContextObservation[]) {
  need(contextHash(plan) === sealedPlanSha256, "Paired study differs from the frozen plan")
  const keys = keyList([...plan.commonRoots, ...plan.factors])
  need(plan.commonRoots.length > 0 && plan.factors.length === 2 && new Set(keys).size === keys.length,
    "Expected two distinct intervention roots and common roots")
  const cases = new Map(plan.cases.map(item => [item.id, item]))
  need(cases.size === plan.cases.length && new Set(plan.cases.map(item => item.sourceSha256)).size === cases.size,
    "Repeated case or source bytes across the study")
  const groupPartition = new Map<string, Partition>()
  for (const item of plan.cases) {
    need(digest(item.sourceSha256) && digest(item.eventSha256) && !!item.group && !!item.id &&
      (item.partition === "TRAIN" || item.partition === "AUDIT"), "Invalid case identity")
    need(!groupPartition.has(item.group) || groupPartition.get(item.group) === item.partition, "A group crosses the TRAIN/AUDIT boundary")
    groupPartition.set(item.group, item.partition)
  }
  need([...groupPartition.values()].includes("TRAIN") && [...groupPartition.values()].includes("AUDIT"), "Both partitions are required")
  const indexed = new Map(plan.cases.map(item => [item.id, new Map<InterventionArm, PairedContextObservation>()]))
  const traces = new Set<string>()
  for (const row of observations) {
    const item = cases.get(row.caseId), arms = indexed.get(row.caseId)
    need(!!item && !!arms && interventionArms.includes(row.arm) && !arms.has(row.arm), "Unexpected or repeated case/arm")
    need(row.stateRevision === plan.stateRevision && row.sourceSha256 === item!.sourceSha256 && row.eventSha256 === item!.eventSha256 &&
      sameKeys(row.roots, interventionRoots(plan, row.arm)), "Observed intervention differs from the frozen source or scope")
    if (row.traceSha256 !== null) {
      need(digest(row.traceSha256) && !traces.has(row.traceSha256), "Execution trace reused across interventions")
      traces.add(row.traceSha256)
    }
    need(row.exit === null || row.exit === 0 || row.exit === 1, "Invalid observed exit")
    need(row.prediction === null || row.prediction === "0" || row.prediction === "1", "Invalid prediction")
    need(row.bodyBytes === null || Number.isSafeInteger(row.bodyBytes) && row.bodyBytes > 0, "Invalid request byte count")
    arms!.set(row.arm, row)
  }
  const expected = cases.size * interventionArms.length
  const pending = expected - observations.length + observations.filter(row =>
    row.prediction === null || row.exit === null || row.traceSha256 === null || row.bodyBytes === null).length
  if (pending) return { status: "INCOMPLETE" as const, expected, pending }

  function score(partition: Partition) {
    const inPartition = plan.cases.filter(item => item.partition === partition)
    const byFile = inPartition.map(item => {
      const arms = indexed.get(item.id)!
      const baselineExit = arms.get("base")!.exit
      need([...arms.values()].every(row => row.exit === baselineExit), "Repeated external measurement disagrees for the same case")
      const correct = (arm: InterventionArm) => Number((arms.get(arm)!.prediction === "1") === (baselineExit === 0))
      return { id: item.id, group: item.group, ...decompose({ base: correct("base"), a: correct("a"), b: correct("b"), both: correct("both") }) }
    })
    const groups = [...new Set(byFile.map(item => item.group))].map(group => {
      const files = byFile.filter(item => item.group === group)
      const allCorrect = (arm: InterventionArm) => Number(files.every(file => file.values[arm] === 1))
      return { group, cases: files.map(file => file.id), ...decompose({ base: allCorrect("base"), a: allCorrect("a"),
        b: allCorrect("b"), both: allCorrect("both") }) }
    })
    const sum = (units: readonly { readonly values: Values }[]) => {
      const total = (arm: InterventionArm) => units.reduce((n, unit) => n + unit.values[arm], 0)
      return decompose({ base: total("base"), a: total("a"), b: total("b"), both: total("both") })
    }
    return { byFile, byGroup: groups, correctFiles: sum(byFile), completeGroups: sum(groups) }
  }
  const train = score("TRAIN"), audit = score("AUDIT")
  const { a, b } = train.correctFiles.allocated
  const selected = a > b ? "a" as const : b > a ? "b" as const : null
  const shuffled = selected === "a" ? "b" as const : selected === "b" ? "a" as const : null
  const uniform = (audit.correctFiles.values.a + audit.correctFiles.values.b) / 2
  return { status: "PAIRED_OUTCOMES_ACCOUNTED" as const, expected, train, audit,
    oneRuleBudget: { selected, shuffled,
      correctFiles: selected === null ? null : audit.correctFiles.values[selected],
      shuffledCorrectFiles: shuffled === null ? null : audit.correctFiles.values[shuffled],
      uniformExpectedCorrectFiles: uniform },
    scope: "FIXED_PAIRED_FILES_AND_DECLARED_GROUP_SUCCESS_NO_POPULATION_INFERENCE" as const }
}
