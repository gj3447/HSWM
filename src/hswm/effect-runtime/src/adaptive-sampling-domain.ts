/** Explicit sampling inputs recorded on the provider wire. */
import { Schema } from "effect"

export const AdaptiveSamplingSchema = Schema.Struct({
  temperature: Schema.Number.pipe(Schema.finite(), Schema.between(0, 2)),
  top_p: Schema.Number.pipe(Schema.finite(), Schema.greaterThan(0), Schema.lessThanOrEqualTo(1)),
  seed: Schema.Number.pipe(Schema.int(), Schema.between(0, 2147483647))
})

export const decodeAdaptiveSampling = Schema.decodeUnknownEither(AdaptiveSamplingSchema, { onExcessProperty: "error" })
