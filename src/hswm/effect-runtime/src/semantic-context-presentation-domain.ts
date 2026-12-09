/** Explicit, deterministic presentation; canonical source frames remain complete. */
import { Either, Schema } from "effect"
import { parseJson } from "./adaptive-domain.js"
import { canonicalAtomV2KeyId } from "./canonical-atom-v2-schema.js"
import { EvidenceResourceScopeSchema, EvidenceStepSchema, type EvidenceStep } from "./semantic-context-evidence-domain.js"
import { contextError, contextJson } from "./semantic-context-domain.js"
import type { ContextAssembly } from "./semantic-context-runtime.js"
import { compileFiniteRuleTable } from "./semantic-context-finite-presentation-domain.js"
import type { FiniteExecutionGuard } from "./semantic-context-finite-execution-domain.js"

export const ContextPresentationSchema = Schema.Literal("canonical_json", "execution_tail", "finite_table_tail", "source_evidence_tail", "evidence_action_compact")
export type ContextPresentation = typeof ContextPresentationSchema.Type
const invalidCompact = (detail: string) => Either.left(contextError("PRESENTATION_INVALID", detail))
const EvidenceEventScope = Schema.Struct({ allowedResources: Schema.optional(EvidenceResourceScopeSchema) })

/** Only exact duplicate roles share an index. The ordered frames recover the complete payload. */
const compactEvidencePayload = (payload: ContextAssembly["payload"]) => Either.gen(function* () {
  const rolePool: Array<ContextAssembly["payload"]["frames"][number]["roles"][number]> = []
  const ids = new Map<string, number>()
  const frames = payload.frames.map(frame => ({ ...frame, roles: frame.roles.map(role => {
    const identity = contextJson(role)
    const existing = ids.get(identity)
    if (existing !== undefined) return existing
    const id = rolePool.length
    ids.set(identity, id)
    rolePool.push(role)
    return id
  }) }))
  const expanded = frames.map(frame => ({ ...frame, roles: frame.roles.map(index => rolePool[index]) }))
  if (contextJson({ ...payload, frames: expanded }) !== contextJson(payload))
    return yield* invalidCompact("Role interning must reproduce the complete original payload")
  return contextJson({ ...payload, contract: "hswm-context-role-pool/v1", frames, sourceContract: payload.contract, rolePool })
})

export const renderContextPrompt = (assembly: Pick<ContextAssembly, "payload">, raw: unknown = "canonical_json") => Either.gen(function* () {
  const mode = yield* Schema.decodeUnknownEither(ContextPresentationSchema)(raw).pipe(Either.mapLeft(() => contextError("PRESENTATION_INVALID", "Unknown context presentation")))
  const canonical = contextJson(assembly.payload)
  if (mode === "canonical_json") return canonical
  if (mode === "source_evidence_tail" || mode === "evidence_action_compact") {
    const compact = mode === "evidence_action_compact"
    const represented = compact ? yield* compactEvidencePayload(assembly.payload) : canonical
    const scope = compact ? yield* Schema.decodeUnknownEither(EvidenceEventScope)(yield* parseJson(assembly.payload.event)) : undefined
    const evidence = []
    const seen = new Set<string>()
    const sourceLabels = new Map<string, string>()
    let current: EvidenceStep | undefined
    for (const frame of assembly.payload.frames) {
      const sources = frame.roles.filter(r => r.role === "evidence")
      const source = sources[0]
      if (sources.length !== 1 || !source) return yield* Either.left(contextError("PRESENTATION_INVALID", "Source extraction requires one evidence participant per complete frame"))
      const pin = { key: source.key, contentSha256: source.contentSha256 }
      let sourceId: string | undefined
      if (compact) {
        const contexts = frame.roles.filter(r => r.role === "context")
        const context = contexts[0]
        if (contexts.length !== 1 || !context) return yield* invalidCompact("Evidence actions require one complete step context per frame")
        const step = yield* Schema.decodeUnknownEither(EvidenceStepSchema)(yield* parseJson(context.contentUtf8), { onExcessProperty: "error" })
          .pipe(Either.mapLeft(() => contextError("PRESENTATION_INVALID", "Evidence action context must contain the bounded step")))
        const matches = step.evidence.filter(e => canonicalAtomV2KeyId(e.key) === canonicalAtomV2KeyId(source.key) && e.sha256 === source.contentSha256)
        const binding = matches[0]
        if (matches.length !== 1 || !binding) return yield* invalidCompact("Citation sourceId must bind the exact evidence role and hash")
        sourceId = binding.sourceId
        current = step
        const existing = sourceLabels.get(sourceId)
        const identity = contextJson(pin)
        if (existing !== undefined && existing !== identity) return yield* invalidCompact("Citation sourceId collision across frames")
        sourceLabels.set(sourceId, identity)
      }
      const identity = contextJson({ ...(sourceId === undefined ? {} : { sourceId }), ...pin })
      if (!seen.has(identity)) { seen.add(identity); evidence.push(identity, source.contentUtf8) }
    }
    if (compact && !current) return yield* invalidCompact("Evidence action requires a current step")
    const currentStep = current && { resource: current.resource, edges: current.edges
      .filter(edge => scope?.allowedResources === undefined || scope.allowedResources.includes(edge.resource))
      .map(edge => ({ edgeId: edge.id, resource: edge.resource })) }
    return ["Execute EVENT using the complete source-bound frames below. Return JSON with prediction and uncertainty strings.", represented,
      ...(compact ? ["LOSSLESS ROLE POOL: each frames[].roles integer indexes the complete role object in rolePool. Expand those ordered references to recover every original frame; no source, role, exception or rule was omitted."] : []),
      "RULES", ...assembly.payload.frames.map(f => f.relation.semantic.semanticText),
      "LITERAL EVIDENCE SOURCE (navigation labels are not document headings)", ...evidence,
      "END OF LITERAL EVIDENCE SOURCE",
      ...(currentStep === undefined ? [] : ["CURRENT EVIDENCE STEP", contextJson(currentStep)]),
      "EVENT", assembly.payload.event,
      compact ? "Apply the current step's supplied rules to EVENT.question. Return prediction as a JSON-encoded FOLLOW, ANSWER or ABSTAIN action, with an uncertainty string. Use the explicit sourceId labels above for citations, never storage atomUid values. FOLLOW uses only current edgeId values. Preserve exact source characters when quoting; do not substitute text extraction for the requested action."
        : "Copy the requested text from the literal evidence above. Preserve its characters. Return only prediction and uncertainty JSON."].join("\n")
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
