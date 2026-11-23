/** Eliminate the final zero-input coordinate from one ordinary disjoint LinUCB policy. */
import { Either } from "effect"
import { chooseActivation, decodeActivationPolicy } from "../../src/hswm/effect-runtime/src/semantic-context-activation-domain.js"
import { contextError, type ContextPlan } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"
import { projectDormantActivationFeatures } from "./dormant-activation-map.mjs"

const refuse = (detail: string) => Either.left(contextError("ACTIVATION_INVALID", detail))

/** Reduce the matrix and RHS together. This projection carries the original
 * scope and feedback identities and grants no permission to admit a new state.
 */
export const projectSchurActivationPolicy = (raw: unknown, encoderRevision: string) => Either.gen(function* () {
  const source = yield* decodeActivationPolicy(raw)
  const dormant = source.config.featureNames.length - 1
  if (source.contract !== "hswm-context-activation-policy/v1" || dormant < 1 ||
      source.pairedCreditEvidence || source.coalitionOutcomeEvidence || encoderRevision === source.config.encoderRevision) {
    return yield* refuse("Schur projection requires ordinary disjoint statistics and a new encoder revision")
  }
  if (source.arms.some(arm => arm.a.some((row, i) => row.some((value, j) => value !== arm.a[j]?.[i])))) {
    return yield* refuse("Schur projection requires exact symmetric precision statistics")
  }
  const arms = source.arms.map(arm => {
    // The native decoder checked the square dimensions and positive definiteness.
    const diagonal = arm.a[dormant]![dormant]!
    const cross = arm.a[dormant]!.slice(0, dormant)
    const dormantResponse = arm.b[dormant]!
    return { ...arm,
      a: arm.a.slice(0, dormant).map((row, i) => row.slice(0, dormant)
        .map((value, j) => value - cross[i]! * cross[j]! / diagonal)),
      b: arm.b.slice(0, dormant).map((value, i) => value - cross[i]! * dormantResponse / diagonal)
    }
  })
  return yield* decodeActivationPolicy({ ...source, arms, config: {
    ...source.config, encoderRevision, featureNames: source.config.featureNames.slice(0, dormant)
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
