/** Eliminate zero-input coordinates from an ordinary disjoint LinUCB policy. */
import { Effect, Either } from "effect"
import { chooseActivation, decodeActivationPolicy, type ActivationPolicy } from "../../src/hswm/effect-runtime/src/semantic-context-activation-domain.js"
import { contextError, contextHash, type ContextPlan } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"
import type { CanonicalAtomV2DurableRuntime } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-runtime.js"
import { readContextActivationSelection } from "../../src/hswm/effect-runtime/src/semantic-context-activation-runtime.js"
import { assembleSelectedSemanticContext } from "../../src/hswm/effect-runtime/src/semantic-context-runtime.js"
import { projectDormantActivationFeatures } from "./dormant-activation-map.mjs"

const refuse = (detail: string) => Either.left(contextError("ACTIVATION_INVALID", detail))

/** Reduce the matrix and RHS together. This projection carries the original
 * scope and feedback identities and grants no permission to admit a new state.
 */
export const projectSchurActivationPolicy = (raw: unknown, encoderRevision: string,
  retainedCoordinates?: readonly number[]) => Either.gen(function* () {
  const source = yield* decodeActivationPolicy(raw)
  const coordinates = source.config.featureNames.map((_, index) => index)
  const retained = retainedCoordinates ?? coordinates.slice(0, -1)
  if (source.contract !== "hswm-context-activation-policy/v1" || retained.length === 0 || retained.length >= coordinates.length ||
      source.pairedCreditEvidence || source.coalitionOutcomeEvidence || encoderRevision === source.config.encoderRevision) {
    return yield* refuse("Schur projection requires ordinary disjoint statistics and a new encoder revision")
  }
  if (retained.some((coordinate, index) => !Number.isInteger(coordinate) || coordinate < 0 || coordinate >= coordinates.length ||
      (index > 0 && coordinate <= retained[index - 1]!))) {
    return yield* refuse("Schur projection requires distinct retained coordinates in source order")
  }
  if (source.arms.some(arm => arm.a.some((row, i) => row.some((value, j) => value !== arm.a[j]?.[i])))) {
    return yield* refuse("Schur projection requires exact symmetric precision statistics")
  }
  // Decreasing original coordinates keep the remaining array indices valid.
  const eliminated = coordinates.filter(index => !retained.includes(index)).reverse()
  const arms = []
  for (const arm of source.arms) {
    let { a, b } = arm
    for (const index of eliminated) {
      const diagonal = a[index]![index]!, cross = a[index]!, response = b[index]!
      if (!Number.isFinite(diagonal) || diagonal <= 0) {
        return yield* refuse("Schur projection encountered a nonpositive pivot")
      }
      const kept = b.map((_, ordinal) => ordinal).filter(ordinal => ordinal !== index)
      a = kept.map(i => kept.map(j => a[i]![j]! - cross[i]! * cross[j]! / diagonal))
      b = kept.map(i => b[i]! - cross[i]! * response / diagonal)
    }
    arms.push({ ...arm, a, b })
  }
  return yield* decodeActivationPolicy({ ...source, arms, config: {
    ...source.config, encoderRevision, featureNames: retained.map(index => source.config.featureNames[index]!)
  } })
})

/** Validate the projected native choice at the use boundary. Exact algebra
 * does not establish equality of the floating-point tie outcomes.
 */
export const checkSchurActivation = (plan: ContextPlan, raw: unknown, rawFeatures: unknown, mode: unknown, encoderRevision: string) =>
  Either.gen(function* () {
    const source = yield* decodeActivationPolicy(raw)
    const policy = yield* projectSchurActivationPolicy(source, encoderRevision)
    const features = yield* projectDormantActivationFeatures(rawFeatures, source.config.encoderRevision,
      encoderRevision, source.config.featureNames.length)
    const reference = yield* chooseActivation(plan, source, rawFeatures, mode)
    const selection = yield* chooseActivation(plan, policy, features, mode)
    if (reference.candidateId !== selection.candidateId) {
      return yield* refuse("Native floating-point selection changes under Schur projection")
    }
    return { policy, features, reference, selection }
  })

type FullReason = "ALL_COORDINATES_ACTIVE" | "PROJECTION_REFUSED" | "NATIVE_CHOICE_CHANGED"

type Selection = Either.Either.Right<ReturnType<typeof chooseActivation>>

const selectView = (plan: ContextPlan, policy: ActivationPolicy, reference: Selection) => {
  const { features, mode } = reference
  const coordinates = features.values.map((_, index) => index)
  const retained = coordinates.filter(index => features.values[index] !== 0)
  const fallback = (reason: FullReason) => ({ status: "FULL" as const, reason, retained: coordinates,
    policy, features, selection: reference })
  if (retained.length === coordinates.length) return fallback("ALL_COORDINATES_ACTIVE")

  const encoderRevision = "hswm-schur/v1/" +
    contextHash([policy.config.encoderRevision, policy.config.featureNames, retained])
  const projectedPolicy = projectSchurActivationPolicy(policy, encoderRevision, retained)
  if (Either.isLeft(projectedPolicy)) return fallback("PROJECTION_REFUSED")
  const projectedFeatures = { ...features, encoderRevision, values: retained.map(index => features.values[index]!) }
  const selection = chooseActivation(plan, projectedPolicy.right, projectedFeatures, mode)
  if (Either.isLeft(selection)) return fallback("PROJECTION_REFUSED")
  if (reference.candidateId !== selection.right.candidateId) return fallback("NATIVE_CHOICE_CHANGED")
  return { status: "MAPPED" as const, retained, policy: projectedPolicy.right, features: projectedFeatures,
    selection: selection.right }
}

/** Recompute from the event and current policy; keep the reference decision
 * when projection is unavailable or changes the selected arm.
 */
export const selectSchurActivation = (plan: ContextPlan, raw: unknown, rawFeatures: unknown, mode: unknown) =>
  Either.gen(function* () {
    const policy = yield* decodeActivationPolicy(raw)
    const reference = yield* chooseActivation(plan, policy, rawFeatures, mode)
    return { ...selectView(plan, policy, reference), reference }
  })

/** Assemble the mapped choice while retaining the authoritative selection
 * descriptor and original policy/feature identity for the execution lineage.
 */
export const assembleSchurActivation = (runtime: CanonicalAtomV2DurableRuntime["Type"], plan: ContextPlan,
  decision: unknown) => Effect.gen(function* () {
    const { policy, selection: reference } = yield* readContextActivationSelection(runtime, plan, decision)
    const view = selectView(plan, policy, reference)
    const assembled = yield* assembleSelectedSemanticContext(runtime, plan,
      { ...reference, candidateId: view.selection.candidateId })
    return { ...assembled, view, sourceContent: reference.policyContent, sourceKey: reference.policyKey }
  })
