/** Event-independent finite relation compilation. No answer oracle or source mutation. */
import { Either } from "effect"
import { createHash } from "node:crypto"
import { decodeFiniteProgram, finiteProgramAccepts } from "./semantic-context-finite-domain.js"
import { contextError, contextHash, contextJson } from "./semantic-context-domain.js"
import { canonicalAtomV2KeyId } from "./canonical-atom-v2-schema.js"
import type { SemanticReadFrame } from "./canonical-atom-v2-llm-semantic-runtime.js"
import type { ContextAssembly } from "./semantic-context-runtime.js"

export const compileFiniteRuleTable = (frame: SemanticReadFrame) => Either.gen(function* () {
  const program = yield* decodeFiniteProgram(frame.relation.semantic.semanticText).pipe(
    Either.mapLeft(e => contextError("FINITE_PRESENTATION_UNKNOWN", e.detail)))
  if (program.variables.some(v => frame.roles[v.roleOrdinal] === undefined)) return yield* Either.left(contextError("FINITE_PRESENTATION_ROLE", "Every variable needs its exact role occurrence"))
  const rows = program.variables.reduce<readonly (readonly string[])[]>((acc, v) => acc.flatMap(row => v.values.map(value => [...row, value])), [[]])
  const allowedRows = rows.filter(row => finiteProgramAccepts(program, row))
  const body = {
    contract: "hswm-finite-rule-table/v1" as const,
    sourceSemanticTextSha256: createHash("sha256").update(frame.relation.semantic.semanticText).digest("hex"),
    relationKey: frame.relation.key, owner: frame.relation.owner, exceptionRefs: frame.relation.semantic.exceptionRefs,
    variables: program.variables.map(v => ({ ...v, participant: frame.roles[v.roleOrdinal] })),
    clauses: program.clauses, completeAssignments: rows.length, allowedRows,
    interpretation: "COMPLETE_CONJUNCTION_EXTENSION_NOT_EVENT_ANSWER_NOT_NATURAL_LANGUAGE_ABSTRACTION" as const
  }
  // JSON strings retain escaping and column identity; empty extension remains explicitly impossible.
  const text = [
    `RULE ${JSON.stringify(frame.relation.key.atomUid)}: all its clauses hold exactly for the following rows.`,
    `Columns, in order: ${JSON.stringify(program.variables.map(v => v.id))}.`,
    ...program.variables.map(v => `Column ${JSON.stringify(v.id)} uses role occurrence ${v.roleOrdinal}; domain ${JSON.stringify(v.values)}.`),
    "BEGIN ALLOWED ROWS", ...allowedRows.map(row => JSON.stringify(row)), "END ALLOWED ROWS",
    "No other row is allowed. All supplied RULE tables must hold together. This table is independent of EVENT."
  ].join("\n")
  if (new TextEncoder().encode(text).byteLength > 65536) return yield* Either.left(contextError("FINITE_PRESENTATION_LIMIT", "Complete readable table exceeds 65536 bytes; no partial table"))
  return { ...body, tableSha256: contextHash(body), text }
})

type Payload = ContextAssembly["payload"]
type Role = SemanticReadFrame["roles"][number]
type Participant = Omit<Role, "referenceType" | "role">
type Incidence = readonly [referenceType: string, role: string, participant: number]
const layout = "hswm-finite-context-incidences/v1"
const compactError = (detail: string) => contextError("FINITE_PRESENTATION_BINDING", detail)

const compactTable = (frame: SemanticReadFrame) => compileFiniteRuleTable(frame).pipe(Either.map(table => ({
  columns: table.variables.map(({ id, roleOrdinal, values }) => ({ id, roleOrdinal, values })),
  allowedRows: table.allowedRows
})))

/** Factor repeated endpoints across frames. Occurrences, revisions and finite tables keep their order. */
export const compileCompactFiniteContext = (payload: Payload) => Either.gen(function* () {
  const byKey = new Map<string, number>()
  const participants: Participant[] = []
  const frames = []
  for (const frame of payload.frames) {
    const { event, roles: occurrences, ...header } = frame
    if (event !== payload.event) return yield* Either.left(compactError("Frame event differs from the bound context"))
    const roles: Incidence[] = []
    for (const { referenceType, role, ...participant } of occurrences) {
      const id = canonicalAtomV2KeyId(participant.key)
      const index = byKey.get(id)
      if (index === undefined) {
        byKey.set(id, participants.length)
        roles.push([referenceType, role, participants.length])
        participants.push(participant)
      } else {
        if (contextJson(participants[index]) !== contextJson(participant)) {
          return yield* Either.left(compactError("A pinned participant has conflicting owner or content"))
        }
        roles.push([referenceType, role, index])
      }
    }
    frames.push({ ...header, roles, table: yield* compactTable(frame) })
  }
  const { frames: _frames, ...context } = payload
  return { contract: layout, context, sourcePayloadSha256: contextHash(payload), participants, frames }
})

type CompactContext = Either.Either.Right<ReturnType<typeof compileCompactFiniteContext>>

/** Verify a decoded compact value against its source commitment and exact complete finite rows. */
export const expandCompactFiniteContext = (compact: CompactContext) => Either.gen(function* () {
  if (compact.contract !== layout) return yield* Either.left(compactError("Unknown compact finite context version"))
  const { contract, event, selectionSha256, requiredOutput } = compact.context
  const used = new Set<number>()
  const frames: SemanticReadFrame[] = []
  for (const entry of compact.frames) {
    const roles: Role[] = []
    for (const [referenceType, role, index] of entry.roles) {
      const participant = Number.isSafeInteger(index) && index >= 0 ? compact.participants[index] : undefined
      if (!participant) return yield* Either.left(compactError("Unresolved participant index"))
      roles.push({ referenceType, role, ...participant })
      used.add(index)
    }
    const frame = { event, stateRevision: entry.stateRevision, relation: entry.relation, roles,
      priorEvidence: entry.priorEvidence, frameSha256: entry.frameSha256 }
    const expected = yield* compactTable(frame)
    if (contextJson(entry.table) !== contextJson(expected)) return yield* Either.left(compactError("Finite table differs from its source relation"))
    frames.push(frame)
  }
  const payload = { contract, event, selectionSha256, frames, requiredOutput }
  if (used.size !== compact.participants.length || contextHash(payload) !== compact.sourcePayloadSha256) {
    return yield* Either.left(compactError("Expanded context differs from the source commitment"))
  }
  return payload
})
