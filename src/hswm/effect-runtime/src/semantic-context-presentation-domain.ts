/** Explicit, deterministic presentation; canonical source frames remain complete. */
import { createHash } from "node:crypto"
import { Either, Schema } from "effect"
import { parseJson } from "./adaptive-domain.js"
import { CanonicalAtomV2ContentSchema, CanonicalAtomV2KeySchema } from "./canonical-atom-v2-schema.js"
import { contextError, contextJson } from "./semantic-context-domain.js"
import type { ContextAssembly } from "./semantic-context-runtime.js"
import { compileFiniteRuleTable } from "./semantic-context-finite-presentation-domain.js"
import type { FiniteExecutionGuard } from "./semantic-context-finite-execution-domain.js"

export const ContextPresentationSchema = Schema.Literal("canonical_json", "semantic_fields_v1", "document_training_fields_v1",
  "document_compact_fields_v1", "execution_tail", "finite_table_tail", "source_evidence_tail")
export type ContextPresentation = typeof ContextPresentationSchema.Type

const Digest = Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/))
const DocumentTrainingEpisode = Schema.Struct({
  caseId: Schema.NonEmptyString, question: Schema.NonEmptyString, document: Digest, operator: Schema.NonEmptyString,
  prediction: Schema.NonEmptyString, evidence: Schema.NonEmptyString, reward: Schema.Literal(0, 1), trace: Digest
})
const DocumentActivationEvent = Schema.Struct({
  contract: Schema.Literal("hswm-document-activation-event/v1"), question: Schema.NonEmptyString, source: Schema.Unknown,
  observedTraining: Schema.optional(Schema.Struct({ sha256: Digest, value: Schema.Struct({
    contract: Schema.Literal("hswm-document-training-observations/v1"), studyPlanSha256: Digest,
    episodes: Schema.Array(DocumentTrainingEpisode)
  }) }))
})

const decodeDocumentEvent = (event: string) => Either.gen(function* () {
  const raw = yield* parseJson(event).pipe(Either.mapLeft(() => contextError("PRESENTATION_INVALID", "Document event is not strict JSON")))
  return yield* Schema.decodeUnknownEither(DocumentActivationEvent)(raw, { onExcessProperty: "error" }).pipe(
    Either.mapLeft(() => contextError("PRESENTATION_INVALID", "Document event differs from its training observation contract")))
})

const modelDocumentEvent = (event: string) => Either.gen(function* () {
  const decoded = yield* decodeDocumentEvent(event)
  if (decoded.observedTraining === undefined) return event
  const { contract, question, source, observedTraining } = decoded
  const episodes = observedTraining.value.episodes.map(({ trace: _trace, ...episode }) => episode)
  return contextJson({ contract, question, source, observedTraining: {
    contract: "hswm-model-document-training-observations/v1", episodes
  } })
})

const CompactDocumentSource = Schema.Struct({ role: Schema.Literal("evidence"), key: CanonicalAtomV2KeySchema,
  owner: Schema.NonEmptyString, content: CanonicalAtomV2ContentSchema, contentUtf8: Schema.NonEmptyString })
const invalidCompact = (detail: string) => Either.left(contextError("PRESENTATION_INVALID", detail))

/** Keep literal text and role incidence in the prompt. Provenance remains in the bound native request. */
const compactDocumentPrompt = (payload: ContextAssembly["payload"]) => Either.gen(function* () {
  const event = yield* decodeDocumentEvent(payload.event)
  const source = yield* Schema.decodeUnknownEither(CompactDocumentSource)(event.source, { onExcessProperty: "error" }).pipe(
    Either.mapLeft(() => contextError("PRESENTATION_INVALID", "Compact input requires a typed document source")))
  const literal = Buffer.from(source.contentUtf8)
  if (source.content.mediaType !== "text/plain" || literal.byteLength !== source.content.byteLength ||
    createHash("sha256").update(literal).digest("hex") !== source.content.sha256) return yield* invalidCompact("Literal document differs from its content descriptor")
  const frames = []
  for (const frame of payload.frames) {
    const { semanticText, disposition, uncertainty, exceptionRefs, trace, outcome } = frame.relation.semantic
    if (trace !== null || outcome !== null || frame.priorEvidence !== null ||
      frame.roles.some(role => role.referenceType !== "hswm:semantic:role")) return yield* invalidCompact("Compact input requires fixed authored rules and declared semantic roles")
    const exceptionRoleIndices = exceptionRefs.map(ref => frame.roles.flatMap((role, index) =>
      role.role === "exception" && role.key.atomUid === ref ? [index] : []))
    if (exceptionRoleIndices.some(indices => indices.length === 0)) return yield* invalidCompact("Compact input lost a declared exception role")
    frames.push({ semanticText, disposition, uncertainty,
      roles: frame.roles.map(({ role, contentUtf8 }) => ({ role, contentUtf8 })), exceptionRoleIndices })
  }
  const observed = event.observedTraining?.value.episodes.map(({ trace: _trace, document: _document, ...episode }) => episode)
  return contextJson({ contract: "hswm-compact-document-model-fields/v1", event: {
    question: event.question, source: { role: source.role, contentUtf8: source.contentUtf8 },
    ...(observed === undefined ? {} : { observedTraining: { episodes: observed } })
  }, frames, requiredOutput: payload.requiredOutput })
})

export const renderContextPrompt = (assembly: Pick<ContextAssembly, "payload">, raw: unknown = "canonical_json") => Either.gen(function* () {
  const mode = yield* Schema.decodeUnknownEither(ContextPresentationSchema)(raw).pipe(Either.mapLeft(() => contextError("PRESENTATION_INVALID", "Unknown context presentation")))
  if (mode === "document_compact_fields_v1") return yield* compactDocumentPrompt(assembly.payload)
  if (mode === "semantic_fields_v1" || mode === "document_training_fields_v1") {
    // The native assembly retains the complete event and execution bindings.
    const { event, frames, requiredOutput } = assembly.payload
    const visibleEvent = mode === "document_training_fields_v1" ? yield* modelDocumentEvent(event) : event
    return contextJson({ contract: "hswm-semantic-context-model-fields/v1", event: visibleEvent, requiredOutput,
      frames: frames.map(({ relation, roles, priorEvidence }) => ({ relation, roles, priorEvidence })) })
  }
  const canonical = contextJson(assembly.payload)
  if (mode === "canonical_json") return canonical
  if (mode === "source_evidence_tail") {
    const evidence = []
    const seen = new Set<string>()
    for (const frame of assembly.payload.frames) {
      const sources = frame.roles.filter(r => r.role === "evidence")
      const source = sources[0]
      if (sources.length !== 1 || !source) return yield* Either.left(contextError("PRESENTATION_INVALID", "Source extraction requires one evidence participant per complete frame"))
      const identity = contextJson({ key: source.key, contentSha256: source.contentSha256 })
      if (!seen.has(identity)) { seen.add(identity); evidence.push(identity, source.contentUtf8) }
    }
    return ["Execute EVENT using the complete source-bound frames below. Return JSON with prediction and uncertainty strings.", canonical,
      "RULES", ...assembly.payload.frames.map(f => f.relation.semantic.semanticText),
      "LITERAL EVIDENCE SOURCE (navigation labels are not document headings)", ...evidence,
      "END OF LITERAL EVIDENCE SOURCE", "EVENT", assembly.payload.event,
      "Copy the requested text from the literal evidence above. Preserve its characters. Return only prediction and uncertainty JSON."].join("\n")
  }
  if (mode === "finite_table_tail") {
    const tables = yield* Either.all(assembly.payload.frames.map(compileFiniteRuleTable))
    return ["Execute the supplied rules on EVENT, preserving mandatory constraints and exceptions. Return only JSON with prediction and uncertainty strings.",
      canonical, "EXECUTE THE EQUIVALENT COMPLETE RULE TABLES BELOW", ...tables.map(t => t.text),
      "Use EVENT values to match input columns; choose an output that satisfies every supplied table. Never choose from rule names.",
      "EVENT TO COMPUTE", assembly.payload.event, "Return only JSON with prediction and uncertainty strings."].join("\n")
  }
  return ["Execute the supplied rules on EVENT, preserving mandatory constraints and exceptions. Return only JSON with prediction and uncertainty strings.",
    canonical, "EXECUTE NOW", ...assembly.payload.frames.map(f => f.relation.semantic.semanticText),
    "EVENT TO COMPUTE", assembly.payload.event, "Apply those rules to this event. Do not infer the answer from rule names."].join("\n")
})

/** The same explicit field mapping is visible to the executor and the verifier. */
export const renderVerifiedContextPrompt = (assembly: Pick<ContextAssembly, "payload">, presentation: ContextPresentation, guard?: FiniteExecutionGuard) =>
  renderContextPrompt(assembly, presentation).pipe(Either.map(prompt => guard === undefined ? prompt :
    [prompt, "EXPLICIT INPUT/OUTPUT BINDINGS", contextJson(guard),
      "Each input reads its named top-level EVENT field as text: JSON strings unchanged; finite numbers and booleans use String(value).",
      "Your prediction string supplies every non-null outputVariable. All bound rules must hold. Return prediction and uncertainty only."].join("\n")))
