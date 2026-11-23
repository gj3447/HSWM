/** Finite prediction options and their exact provider response format. */
import { Schema } from "effect"

export const PredictionOptionsSchema = Schema.Array(Schema.NonEmptyString.pipe(Schema.maxLength(8192))).pipe(
  Schema.minItems(1), Schema.maxItems(16), Schema.filter(options => new Set(options).size === options.length),
  Schema.filter(options => new TextEncoder().encode(JSON.stringify(options)).byteLength <= 65536)
)
export const decodePredictionOptions = Schema.decodeUnknownEither(PredictionOptionsSchema)
export const evidenceActionUncertaintyFormat = "evidence_action_v1"
export const UncertaintyFormatSchema = Schema.Literal("sentence_indices_v1", evidenceActionUncertaintyFormat)
export const decodeUncertaintyFormat = Schema.decodeUnknownEither(UncertaintyFormatSchema)
export type UncertaintyFormat = typeof UncertaintyFormatSchema.Type

export const maximumUncertaintyLength = 256
const sentenceIndicesPattern = /^EVIDENCE: (none|[0-9]+(,[0-9]+){0,4})$/
const uncertaintyLength = (format?: UncertaintyFormat): number => format === evidenceActionUncertaintyFormat ? 8192 : maximumUncertaintyLength
export const validUncertaintyFormat = (text: string, format?: UncertaintyFormat): boolean =>
  text.length >= 1 && text.length <= uncertaintyLength(format) &&
  (format !== "sentence_indices_v1" || sentenceIndicesPattern.exec(text)?.[0] === text)

export const predictionResponseFormat = (options: ReadonlyArray<string>, format?: UncertaintyFormat) => ({
  type: "json_schema" as const,
  json_schema: { name: "hswm_prediction", strict: true,
    schema: { type: "object", properties: {
      prediction: { type: "string", enum: [...options] },
      uncertainty: { type: "string", minLength: 1, maxLength: uncertaintyLength(format),
        ...(format === "sentence_indices_v1" ? { pattern: sentenceIndicesPattern.source } : {}) }
    }, required: ["prediction", "uncertainty"], additionalProperties: false }
  }
})
