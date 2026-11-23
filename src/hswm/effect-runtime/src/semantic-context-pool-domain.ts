/** A reversible transport view over the existing, fully bound context payload. */
import { Either } from "effect"
import { canonicalAtomV2KeyId } from "./canonical-atom-v2-schema.js"
import type { SemanticReadFrame } from "./canonical-atom-v2-llm-semantic-runtime.js"
import { contextError, contextHash, contextJson } from "./semantic-context-domain.js"
import type { ContextAssembly } from "./semantic-context-runtime.js"

type Payload = ContextAssembly["payload"]
type Role = SemanticReadFrame["roles"][number]
type Participant = Omit<Role, "referenceType" | "role">
type Incidence = readonly [referenceType: string, role: string, index: number]
type PooledFrame = Omit<SemanticReadFrame, "event" | "roles"> & { readonly roles: readonly Incidence[] }
const contract = "hswm-pooled-semantic-context/v1"
const invalid = (detail: string) => Either.left(contextError("PRESENTATION_INVALID", detail))

export const poolContextFrames = (payload: Payload) => Either.gen(function* () {
  const indices = new Map<string, number>()
  const participants: Participant[] = []
  const frames: PooledFrame[] = []
  for (const frame of payload.frames) {
    const { event, roles: occurrences, ...header } = frame
    if (event !== payload.event) return yield* invalid("Frame event differs from the bound context")
    const roles: Incidence[] = []
    for (const { referenceType, role, ...participant } of occurrences) {
      const id = canonicalAtomV2KeyId(participant.key)
      let index = indices.get(id)
      if (index === undefined) {
        index = participants.length
        indices.set(id, index)
        participants.push(participant)
      } else if (contextJson(participants[index]) !== contextJson(participant)) {
        return yield* invalid("A pinned participant has conflicting owner or content")
      }
      roles.push([referenceType, role, index])
    }
    frames.push({ ...header, roles })
  }
  return { participants, frames }
})

export interface PooledSemanticContext {
  readonly contract: typeof contract
  readonly context: Omit<Payload, "frames">
  readonly sourcePayloadSha256: string
  readonly participants: readonly Participant[]
  readonly frames: readonly PooledFrame[]
}

const exact = (value: unknown, names: readonly string[]) =>
  value !== null && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name))

/** Expand a decoded view against the independently bound source digest. */
export const expandPooledContext = (pooled: PooledSemanticContext, sourcePayloadSha256: string) => Either.gen(function* () {
  if (!exact(pooled, ["contract", "context", "sourcePayloadSha256", "participants", "frames"]) ||
      pooled.contract !== contract || pooled.sourcePayloadSha256 !== sourcePayloadSha256 ||
      !exact(pooled.context, ["contract", "event", "selectionSha256", "requiredOutput"]) ||
      !Array.isArray(pooled.frames) || !Array.isArray(pooled.participants)) return yield* invalid("Invalid pooled context envelope")
  const { event, contract: payloadContract, selectionSha256, requiredOutput } = pooled.context
  const used = new Set<number>()
  const frames: SemanticReadFrame[] = []
  for (const frame of pooled.frames as readonly PooledFrame[]) {
    if (!exact(frame, ["stateRevision", "relation", "priorEvidence", "frameSha256", "roles"]) || !Array.isArray(frame.roles)) {
      return yield* invalid("Invalid pooled frame fields")
    }
    const roles: Role[] = []
    for (const role of frame.roles as readonly Incidence[]) {
      if (!Array.isArray(role) || role.length !== 3) return yield* invalid("Invalid participant incidence")
      const [referenceType, name, index] = role
      const participant = Number.isSafeInteger(index) && index >= 0 ? pooled.participants[index] : undefined
      if (!participant || !exact(participant, ["key", "owner", "contentSha256", "contentUtf8"])) {
        return yield* invalid("Unresolved pooled participant")
      }
      roles.push({ referenceType, role: name, ...participant })
      used.add(index)
    }
    frames.push({ event, stateRevision: frame.stateRevision, relation: frame.relation, roles,
      priorEvidence: frame.priorEvidence, frameSha256: frame.frameSha256 })
  }
  const restored: Payload = { contract: payloadContract, event, selectionSha256, frames, requiredOutput }
  if (used.size !== pooled.participants.length || contextHash(restored) !== sourcePayloadSha256) {
    return yield* invalid("Expanded context differs from its bound source payload")
  }
  return restored
})

export const compilePooledContext = (payload: Payload) => Either.gen(function* () {
  const { frames: _frames, ...context } = payload
  const parts = yield* poolContextFrames(payload)
  const sourcePayloadSha256 = contextHash(payload)
  const pooled: PooledSemanticContext = { contract, context, sourcePayloadSha256, ...parts }
  const restored = yield* expandPooledContext(pooled, sourcePayloadSha256)
  if (contextJson(restored) !== contextJson(payload)) return yield* invalid("Pooled context must preserve the entire original payload")
  return pooled
})
