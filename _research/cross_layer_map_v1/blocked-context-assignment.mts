/** Exact audit for one independently randomized treatment per two-case block. */
import { canonicalAtomV2KeyId, type CanonicalAtomV2Key } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-schema.js"
import { contextHash } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"

type Arm = "treatment" | "control"
type Identity = { readonly id: string; readonly sourceSha256: string; readonly eventSha256: string }
type Policy = { readonly key: CanonicalAtomV2Key; readonly candidate: string; readonly evidenceSha256: string | null }
type Block = readonly [Identity, Identity]
export type BlockedAssignment = {
  readonly contract: "hswm-context-blocked-assignment/v1"
  readonly blocks: readonly Block[]
  readonly policies: Readonly<Record<Arm, Policy>>
  readonly draw: number
  readonly law: "INDEPENDENT_FAIR_SWAP_IN_EACH_TWO_CASE_BLOCK"
}
export type AssignmentOutcome = Identity & {
  readonly policyKey: CanonicalAtomV2Key
  readonly chosen: string
  readonly evidenceSha256: string | null
  readonly traceSha256: string
  readonly prediction: "0" | "1"
  readonly exit: 0 | 1
}
type Row = Identity & { readonly block: number; readonly arm: Arm }
const need = (ok: boolean, message: string): void => { if (!ok) throw new Error(message) }
const digest = (value: string) => /^[a-f0-9]{64}$/.test(value)
const opposite = (arm: Arm): Arm => arm === "treatment" ? "control" : "treatment"
const correct = (outcome: AssignmentOutcome) => Number((outcome.prediction === "1") === (outcome.exit === 0))

export function assignmentSchedule(plan: BlockedAssignment) {
  need(plan.contract === "hswm-context-blocked-assignment/v1" && plan.law === "INDEPENDENT_FAIR_SWAP_IN_EACH_TWO_CASE_BLOCK" &&
    plan.blocks.length >= 1 && plan.blocks.length <= 16 && Number.isSafeInteger(plan.draw) &&
    plan.draw >= 0 && plan.draw < 2 ** plan.blocks.length, "Invalid frozen two-case block assignment")
  need(canonicalAtomV2KeyId(plan.policies.treatment.key) !== canonicalAtomV2KeyId(plan.policies.control.key), "Distinct policies are required")
  for (const policy of Object.values(plan.policies)) {
    need(policy.candidate.length > 0 && (policy.evidenceSha256 === null || digest(policy.evidenceSha256)), "Invalid policy evidence binding")
  }
  const cases = plan.blocks.flatMap(block => [...block])
  need(plan.blocks.every(block => block.length === 2) && cases.every(item => !!item.id && digest(item.sourceSha256) && digest(item.eventSha256)) &&
    new Set(cases.map(item => item.id)).size === cases.length &&
    new Set(cases.map(item => item.eventSha256)).size === cases.length &&
    new Set(cases.map(item => item.sourceSha256)).size === cases.length, "Cases and source bindings must be distinct")
  return plan.blocks.flatMap((block, index) => {
    const treated = Math.floor(plan.draw / 2 ** index) % 2
    return block.map((item, position): Row => ({ ...item, block: index, arm: position === treated ? "treatment" : "control" }))
  })
}

export function sealBlockedAssignment(blocks: readonly Block[], policies: BlockedAssignment["policies"], draw: number) {
  const plan = { contract: "hswm-context-blocked-assignment/v1", blocks, policies, draw,
    law: "INDEPENDENT_FAIR_SWAP_IN_EACH_TWO_CASE_BLOCK" } as const
  assignmentSchedule(plan)
  return { plan, planSha256: contextHash(plan) }
}

function indexOutcomes(plan: BlockedAssignment, schedule: readonly Row[], observed: readonly AssignmentOutcome[], traces: Set<string>) {
  const expected = new Map(schedule.map(row => [row.id, row]))
  const index = new Map<string, AssignmentOutcome>()
  for (const item of observed) {
    const row = expected.get(item.id)
    if (!row || index.has(item.id) || traces.has(item.traceSha256)) throw new Error("Unexpected case, duplicate case or reused trace")
    const policy = plan.policies[row.arm]
    need(item.sourceSha256 === row.sourceSha256 && item.eventSha256 === row.eventSha256 &&
      canonicalAtomV2KeyId(item.policyKey) === canonicalAtomV2KeyId(policy.key) &&
      item.chosen === policy.candidate && item.evidenceSha256 === policy.evidenceSha256, "Outcome differs from its assigned source or policy")
    need(digest(item.traceSha256) && (item.prediction === "0" || item.prediction === "1") &&
      (item.exit === 0 || item.exit === 1), "Invalid observed result")
    traces.add(item.traceSha256)
    index.set(item.id, item)
  }
  return index
}

/** Estimate from the assigned arm only. Missing observations remain pending. */
export function assessAssignedOutcomes(plan: BlockedAssignment, planSha256: string, observed: readonly AssignmentOutcome[]) {
  need(contextHash(plan) === planSha256, "Assignment differs from its sealed plan")
  const schedule = assignmentSchedule(plan)
  const index = indexOutcomes(plan, schedule, observed, new Set())
  const pending = schedule.length - index.size
  if (pending) return { status: "INCOMPLETE" as const, pending }
  const byArm = (arm: Arm) => schedule.filter(row => row.arm === arm).reduce((n,row) => n + correct(index.get(row.id)!),0)
  const treatmentCorrect = byArm("treatment"), controlCorrect = byArm("control")
  return { status: "ASSIGNED_OUTCOMES_COMPLETE" as const, treatmentCorrect, controlCorrect,
    estimate: { numerator: treatmentCorrect - controlCorrect, denominator: plan.blocks.length } }
}

/** Each block contributes either T(a)-C(b) or T(b)-C(a), with equal probability.
 * Their mean is half of the sum of the two within-case effects.
 */
export function verifyBlockedDesign(plan: BlockedAssignment, planSha256: string,
  assigned: readonly AssignmentOutcome[], crossover: readonly AssignmentOutcome[]) {
  const estimate = assessAssignedOutcomes(plan, planSha256, assigned)
  if (estimate.status === "INCOMPLETE") return estimate
  const schedule = assignmentSchedule(plan)
  const assignedById = new Map(assigned.map(row => [row.id, row]))
  const traces = new Set(assigned.map(row => row.traceSha256))
  const crossed = indexOutcomes(plan, schedule.map(row => ({ ...row, arm: opposite(row.arm) })), crossover, traces)
  const pending = schedule.length - crossed.size
  if (pending) return { status: "INCOMPLETE" as const, pending }
  const responses = new Map(schedule.map(row => {
    const first = assignedById.get(row.id)!, second = crossed.get(row.id)!
    need(first.exit === second.exit, "External outcome changed between assigned and crossed executions")
    return [row.id, { treatment: correct(row.arm === "treatment" ? first : second),
      control: correct(row.arm === "control" ? first : second) }] as const
  }))
  let scores = new Map([[0, 1]])
  for (const [a,b] of plan.blocks) {
    const left = responses.get(a.id)!, right = responses.get(b.id)!
    const next = new Map<number, number>()
    for (const [total,count] of scores) for (const delta of [left.treatment-right.control, right.treatment-left.control]) {
      next.set(total+delta, (next.get(total+delta) ?? 0)+count)
    }
    scores = next
  }
  const assignments = 2 ** plan.blocks.length
  const distribution = [...scores].sort((a,b)=>a[0]-b[0]).map(([numerator, count]) => ({ numerator, count }))
  const observedEffect = [...responses.values()].reduce((n,row)=>n+row.treatment-row.control,0)
  const designExpectedNumerator = distribution.reduce((n,row)=>n+row.numerator*row.count,0)
  need(distribution.reduce((n,row)=>n+row.count,0) === assignments &&
    distribution.some(row=>row.numerator===estimate.estimate.numerator) &&
    2*designExpectedNumerator === observedEffect*assignments, "The enumerated design does not reproduce the crossed contrast")
  return { status: "BLOCKED_DESIGN_VERIFIED" as const, assignedEstimate: estimate,
    crossedEffect: { numerator: observedEffect, denominator: schedule.length }, assignments,
    expectedEstimate: { numerator: designExpectedNumerator, denominator: assignments*plan.blocks.length },
    distribution }
}
