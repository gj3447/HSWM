/** Read-only projection of a two-coordinate disjoint LinUCB policy. */
import { Either, Schema } from "effect"
import { ActivationFeaturesSchema, decodeActivationPolicy } from "../../src/hswm/effect-runtime/src/semantic-context-activation-domain.js"
import { contextError } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"

const outsideScope = (detail: string) => Either.left(contextError("ACTIVATION_INVALID", detail))

/** The mapped statistics retain the arm order, observations and evidence identity.
 * The caller still needs the scope and admission contract to write a policy.
 */
export const projectDormantActivationPolicy = (raw: unknown, encoderRevision: string) => Either.gen(function* () {
  const full = yield* decodeActivationPolicy(raw)
  if (full.contract !== "hswm-context-activation-policy/v1" || full.config.featureNames.length !== 2 ||
      full.pairedCreditEvidence || full.coalitionOutcomeEvidence) {
    return yield* outsideScope("Projection requires a two-coordinate disjoint policy with ordinary feedback")
  }
  if (encoderRevision === full.config.encoderRevision) return yield* outsideScope("A compact encoder needs a distinct revision")
  if (full.arms.some(arm => arm.a[0]?.[1] !== 0 || arm.a[1]?.[0] !== 0)) {
    return yield* outsideScope("Correlated activation statistics cannot drop a coordinate")
  }
  return yield* decodeActivationPolicy({ ...full,
    config: { ...full.config, encoderRevision, featureNames: full.config.featureNames.slice(0, 1) },
    arms: full.arms.map(arm => ({ ...arm, a: [[arm.a[0]![0]!]], b: arm.b.slice(0, 1) }))
  })
})

export const projectDormantActivationFeatures = (raw: unknown, sourceEncoder: string, encoderRevision: string, dimension = 2) =>
  Either.gen(function* () {
    const full = yield* Schema.decodeUnknownEither(ActivationFeaturesSchema)(raw, { onExcessProperty: "error" }).pipe(
      Either.mapLeft(() => contextError("ACTIVATION_INVALID", "Invalid activation features for projection")))
    const retained = full.values.slice(0, -1)
    if (!encoderRevision || encoderRevision === sourceEncoder || full.encoderRevision !== sourceEncoder ||
        !Number.isInteger(dimension) || dimension < 2 || full.values.length !== dimension ||
        retained.every(value => value === 0) || full.values[dimension - 1] !== 0) {
      return yield* outsideScope("Projection requires this encoder and a zero dormant coordinate")
    }
    return { ...full, encoderRevision, values: retained }
  })
