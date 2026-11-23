/** Effect shell for the bounded semantic-program data contract. */
import { Data, Effect, Either, Schema } from "effect"

import { AdaptiveExecutorError, type AdaptiveHttpClientShape } from "./adaptive-executor.js"
import { parseJson } from "./adaptive-domain.js"
import { contextHash } from "./semantic-context-domain.js"
import { CanonicalAtomV2DurableRuntime, type CanonicalAtomV2DurableState } from "./canonical-atom-v2-durable-runtime.js"
import {
  executeLlmSemanticRelation, LlmSemanticRuntimeError, readLlmSemanticFrame, readLlmSemanticTraceForFrame,
  type LlmSemanticCell, type SemanticTrace
} from "./canonical-atom-v2-llm-semantic-runtime.js"
import { CanonicalAtomV2ContentSchema, CanonicalAtomV2KeySchema, canonicalAtomV2KeyId,
  type CanonicalAtomV2, type CanonicalAtomV2Key } from "./canonical-atom-v2-schema.js"
import {
  HSWM_COMPOSED_SEMANTIC_PROGRAM_MAX_DEPTH, HSWM_COMPOSED_SEMANTIC_PROGRAM_MEDIA_TYPE, HSWM_SEMANTIC_PROGRAM_KIND,
  HSWM_SEMANTIC_PROGRAM_MAX_BYTES, HSWM_SEMANTIC_PROGRAM_MAX_STEPS, HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE,
  SemanticProgramError, resolveComposedSemanticProgramMembers, resolveCurrentSemanticAtom,
  resolveSemanticProgram, type ResolvedSemanticProgram, type ResolvedSemanticProgramStep
} from "./canonical-atom-v2-semantic-program.js"

export interface SemanticProgramKernelRegistry {
  readonly [kernelId: string]: LlmSemanticCell | undefined
}

export interface RunSemanticProgramInput {
  readonly programUid: string
  readonly kernels: SemanticProgramKernelRegistry
  readonly http: AdaptiveHttpClientShape
  /** Host policy; graph content cannot request more work than this. */
  readonly maximumSteps: number
}

export interface SemanticProgramExecution {
  readonly programKey: CanonicalAtomV2Key
  readonly programContent: { readonly mediaType: string; readonly byteLength: number; readonly sha256: string }
  readonly stateRevision: number
  readonly traces: ReadonlyArray<Readonly<{ readonly role: string; readonly target: CanonicalAtomV2Key; readonly trace: SemanticTrace }>>
  readonly completion: "ALL_STEPS_EXECUTED_WITHOUT_CANONICAL_STATE_DRIFT"
}

const sameKey = (left: CanonicalAtomV2Key, right: CanonicalAtomV2Key): boolean =>
  canonicalAtomV2KeyId(left) === canonicalAtomV2KeyId(right)
const failure = (code: SemanticProgramError["code"], detail: string) => new SemanticProgramError({ code, detail })

const load = (runtime: CanonicalAtomV2DurableRuntime["Type"], programUid: string) => Effect.gen(function* () {
  const state = yield* runtime.snapshot
  const program = yield* resolveCurrentSemanticAtom(state.canonical.atoms, programUid)
  if (program.kind !== HSWM_SEMANTIC_PROGRAM_KIND || program.content.mediaType !== HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE ||
    program.content.byteLength < 1 || program.content.byteLength > HSWM_SEMANTIC_PROGRAM_MAX_BYTES || !/^[0-9a-f]{64}$/.test(program.content.sha256)) {
    return yield* Effect.fail(failure("CONTENT_INVALID", "program kind or descriptor is outside the bounded contract"))
  }
  const bytes = yield* runtime.readContent(program.content)
  const resolved = resolveSemanticProgram(state, programUid, bytes)
  if (resolved._tag === "Left") return yield* Effect.fail(resolved.left)
  return resolved.right
})

const stable = (runtime: CanonicalAtomV2DurableRuntime["Type"], expected: ResolvedSemanticProgram) =>
  load(runtime, expected.program.key.atomUid).pipe(Effect.flatMap(actual =>
    actual.stateRevision === expected.stateRevision && sameKey(actual.program.key, expected.program.key) &&
    actual.program.content.sha256 === expected.program.content.sha256 &&
    actual.steps.length === expected.steps.length &&
    actual.steps.every((step, index) => sameKey(step.target, expected.steps[index]!.target))
      ? Effect.succeed(actual)
      : Effect.fail(failure("PROGRAM_NOT_CURRENT", "canonical program or a pinned target changed during execution"))))

const snapshotCell = (cell: LlmSemanticCell): LlmSemanticCell => Object.freeze({
  base_url: cell.base_url,
  model: cell.model,
  ...(cell.api_key_env === undefined ? {} : { api_key_env: cell.api_key_env }),
  max_tokens: cell.max_tokens
})
const snapshotKernels = (kernels: SemanticProgramKernelRegistry): SemanticProgramKernelRegistry => Object.freeze(
  Object.fromEntries(Object.entries(kernels).map(([id, cell]) => [id, cell === undefined ? undefined : snapshotCell(cell)]))
)

/**
 * Executes only fixed prediction opcodes. It neither learns nor admits graph
 * state; a caller retains those authorities. State is checked before each
 * dispatch and once after the final response.
 */
export const runSemanticProgram = (input: RunSemanticProgramInput) => {
  const captured = Object.freeze({
    programUid: input.programUid,
    maximumSteps: input.maximumSteps,
    http: input.http,
    kernels: snapshotKernels(input.kernels)
  })
  return Effect.gen(function* () {
  if (!Number.isSafeInteger(captured.maximumSteps) || captured.maximumSteps < 1 || captured.maximumSteps > HSWM_SEMANTIC_PROGRAM_MAX_STEPS) return yield* Effect.fail(failure("CONTENT_INVALID", "host maximumSteps is outside the bounded range"))
  const runtime = yield* CanonicalAtomV2DurableRuntime
  const resolved = yield* load(runtime, captured.programUid)
  if (resolved.steps.length > captured.maximumSteps) return yield* Effect.fail(failure("CONTENT_INVALID", "program exceeds host execution budget"))
  // The graph names a kernel; it never supplies a transport endpoint, secret,
  // or capability. Snapshot caller capability bindings before the first yield.
  const boundSteps = resolved.steps.map(step => {
    const cell = Object.hasOwn(captured.kernels, step.kernelId) ? captured.kernels[step.kernelId] : undefined
    return cell === undefined ? null : Object.freeze({ step, cell: snapshotCell(cell) })
  })
  if (boundSteps.some(binding => binding === null)) return yield* Effect.fail(failure("CONTENT_INVALID", "caller registry lacks one declared kernel"))
  const traces: Array<Readonly<{ readonly role: string; readonly target: CanonicalAtomV2Key; readonly trace: SemanticTrace }>> = []
  for (const binding of boundSteps as ReadonlyArray<{ readonly step: ResolvedSemanticProgram["steps"][number]; readonly cell: LlmSemanticCell }>) {
    const { step, cell } = binding
    yield* stable(runtime, resolved)
    const trace = yield* executeLlmSemanticRelation(runtime, step.target.atomUid, step.event, cell, captured.http, frame => {
      if (sameKey(frame.relation.key, step.target) && frame.stateRevision === resolved.stateRevision) return Either.right(undefined)
      return Either.left(new LlmSemanticRuntimeError({ code: "FRAME_STALE", detail: `target changed before dispatch: ${step.role}` }))
    })
    traces.push(Object.freeze({ role: step.role, target: Object.freeze({ ...step.target }), trace }))
  }
  yield* stable(runtime, resolved)
  return Object.freeze({
    programKey: Object.freeze({ ...resolved.program.key }),
    programContent: Object.freeze({ ...resolved.program.content }),
    stateRevision: resolved.stateRevision,
    traces: Object.freeze(traces),
    completion: "ALL_STEPS_EXECUTED_WITHOUT_CANONICAL_STATE_DRIFT" as const
  }) satisfies SemanticProgramExecution
})
}

export interface RunComposedSemanticProgramInput extends RunSemanticProgramInput {
  /** Maximum edges from the selected program to any leaf program. A leaf is depth zero. */
  readonly maximumDepth: number
  /** Episode input shared by every leaf, with its declared step event retained. */
  readonly inputEvent?: string
}
export type ComposedScopeInput = Omit<RunComposedSemanticProgramInput, "http">

export interface ComposedSemanticLeafScope {
  readonly path: readonly string[]
  readonly ancestry: readonly SemanticProgramAncestor[]
  readonly owners: readonly string[]
  readonly target: CanonicalAtomV2Key
  readonly frameSha256: string
  readonly kernelId: string
  readonly kernelSha256: string
  readonly requestedOutputTokens: number
}

export interface ComposedSemanticProgramScope {
  readonly contract: "hswm-composed-program-scope/v1"
  readonly root: SemanticProgramAncestor
  readonly stateRevision: number
  readonly leaves: readonly ComposedSemanticLeafScope[]
}

/** Authorization passed by the trusted host that owns the kernel registry. */
export interface ComposedSemanticProgramAuthorization {
  readonly scopeSha256: string
  readonly grants: readonly { readonly owner: string; readonly path: readonly string[]; readonly maximumOutputTokens: number }[]
}

export interface RunScopedComposedSemanticProgramInput extends RunComposedSemanticProgramInput {
  readonly authorization: ComposedSemanticProgramAuthorization
  readonly revalidateLeaf?: ComposedLeafAuthorizationCheck
  readonly tokenBudget?: ComposedTokenBudget
}

/** The host supplies a local encoder for the actual outbound request. */
export interface ComposedTokenBudget {
  readonly maximumTokens: number
  readonly meterId: string
  readonly countInputTokens: (wireBody: Uint8Array) => Effect.Effect<number, unknown>
}

interface ComposedTokenReservation {
  readonly wireContent: CanonicalAtomV2["content"]
  readonly inputTokens: number
}

export interface ComposedTokenBudgetRecord {
  readonly maximumTokens: number
  readonly meterId: string
  readonly reservedTokens: number
  readonly reservations: readonly ComposedTokenReservation[]
}

const tokenWireMediaType = "application/vnd.hswm.composed-budget-request-v1+json"

/** An optional host check for revocable permission at the transport boundary. */
export type ComposedLeafAuthorizationCheck = (input: {
  readonly scopeSha256: string
  readonly leaf: ComposedSemanticLeafScope
}) => Effect.Effect<boolean, unknown>

/** The host must grant this claim atomically and durably at most once per receipt. */
export type ComposedContinuationClaim = (input: {
  readonly scopeSha256: string
  readonly receipt: CanonicalAtomV2["content"]
}) => Effect.Effect<boolean, unknown>

export interface ContinueScopedComposedSemanticProgramInput extends RunScopedComposedSemanticProgramInput {
  readonly priorFailureReceipt: CanonicalAtomV2["content"]
  readonly claimContinuation: ComposedContinuationClaim
}

export interface SemanticProgramAncestor {
  readonly key: CanonicalAtomV2Key
  readonly owner: string
  readonly content: CanonicalAtomV2["content"]
}

export interface ComposedSemanticProgramTrace {
  readonly path: ReadonlyArray<string>
  readonly ancestry: ReadonlyArray<SemanticProgramAncestor>
  readonly target: CanonicalAtomV2Key
  readonly trace: SemanticTrace
}

export interface ComposedSemanticProgramExecution {
  readonly root: SemanticProgramAncestor
  readonly stateRevision: number
  readonly traces: ReadonlyArray<ComposedSemanticProgramTrace>
  readonly continuedFrom?: string
  readonly tokenBudget?: ComposedTokenBudgetRecord
  readonly completion: "ALL_STEPS_EXECUTED_WITHOUT_CANONICAL_STATE_DRIFT"
}

export const HSWM_COMPOSED_PROGRAM_FAILURE_MEDIA_TYPE = "application/vnd.hswm.composed-program-failure-v1+json"
export type ComposedLeafTransportState = "NOT_HANDED_TO_TRANSPORT" | "HANDED_TO_TRANSPORT" | "RESPONSE_RETURNED"

interface ComposedFailedLeaf {
  readonly path: readonly string[]
  readonly ancestry: readonly SemanticProgramAncestor[]
  readonly target: CanonicalAtomV2Key
  readonly transport: ComposedLeafTransportState
}

export interface ComposedProgramFailureRecord {
  readonly contract: "hswm-composed-program-failure/v1"
  readonly root: SemanticProgramAncestor
  readonly stateRevision: number
  readonly plannedLeaves: number
  readonly scopeSha256?: string
  readonly continuedFrom?: string
  readonly tokenBudget?: ComposedTokenBudgetRecord
  readonly completed: ReadonlyArray<Readonly<{
    readonly path: readonly string[]
    readonly ancestry: readonly SemanticProgramAncestor[]
    readonly target: CanonicalAtomV2Key
    readonly traceContent: SemanticTrace["traceContent"]
  }>>
  readonly phase: "LEAF" | "FINAL_STATE_CHECK"
  readonly failedLeaf: ComposedFailedLeaf | null
  readonly failureTag: string
  readonly failureCode: string | null
}

type ComposedLeafFailure = SemanticProgramError | Effect.Effect.Error<ReturnType<typeof executeLlmSemanticRelation>>
export class ComposedSemanticProgramFailure extends Data.TaggedError("ComposedSemanticProgramFailure")<{
  readonly original: ComposedLeafFailure
  readonly record: ComposedProgramFailureRecord
  readonly receipt: CanonicalAtomV2["content"] | null
}> {}

interface ComposedSemanticStep {
  readonly path: ReadonlyArray<string>
  readonly ancestry: ReadonlyArray<SemanticProgramAncestor>
  readonly step: ResolvedSemanticProgramStep
}

const ancestor = (atom: CanonicalAtomV2): SemanticProgramAncestor => Object.freeze({
  key: Object.freeze({ ...atom.key }), owner: atom.responsibilityOwner, content: Object.freeze({ ...atom.content })
})

export const planSemanticComposition = (
  runtime: CanonicalAtomV2DurableRuntime["Type"],
  state: CanonicalAtomV2DurableState,
  root: CanonicalAtomV2,
  maximumDepth: number,
  maximumSteps: number
) => Effect.gen(function* () {
  const steps: Array<ComposedSemanticStep> = []
  const active = new Set<string>()
  const visit = (
    program: CanonicalAtomV2, path: ReadonlyArray<string>, ancestors: ReadonlyArray<SemanticProgramAncestor>
  ): Effect.Effect<void, SemanticProgramError | Effect.Effect.Error<ReturnType<typeof runtime.readContent>>> => Effect.gen(function* () {
    const id = canonicalAtomV2KeyId(program.key)
    if (active.has(id)) return yield* Effect.fail(failure("COMPOSITION_CYCLE", `cyclic program incidence at ${program.key.atomUid}`))
    if (path.length > maximumDepth || steps.length === maximumSteps) {
      return yield* Effect.fail(failure("COMPOSITION_LIMIT", "composition exceeds host depth or dispatch budget"))
    }
    const { content } = program
    if (program.kind !== HSWM_SEMANTIC_PROGRAM_KIND || content.byteLength < 1 || content.byteLength > HSWM_SEMANTIC_PROGRAM_MAX_BYTES ||
      (content.mediaType !== HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE && content.mediaType !== HSWM_COMPOSED_SEMANTIC_PROGRAM_MEDIA_TYPE)) {
      return yield* Effect.fail(failure("CONTENT_INVALID", "program kind or descriptor is outside the bounded composition contract"))
    }
    const bytes = yield* runtime.readContent(content)
    const ancestry = Object.freeze([...ancestors, ancestor(program)])
    if (content.mediaType === HSWM_SEMANTIC_PROGRAM_MEDIA_TYPE) {
      const resolved = yield* resolveSemanticProgram(state, program.key.atomUid, bytes)
      if (steps.length + resolved.steps.length > maximumSteps) {
        return yield* Effect.fail(failure("COMPOSITION_LIMIT", "composition exceeds total host dispatch budget"))
      }
      for (const step of resolved.steps) steps.push(Object.freeze({ path: Object.freeze([...path, step.role]), ancestry, step }))
      return
    }
    const members = yield* resolveComposedSemanticProgramMembers(state.canonical.atoms, program, bytes)
    active.add(id)
    for (const member of members) yield* visit(member.program, [...path, member.role], ancestry)
    active.delete(id)
  })
  yield* visit(root, [], [])
  return Object.freeze(steps)
})

const captureComposedScope = (input: ComposedScopeInput) => ({
  programUid: input.programUid, maximumDepth: input.maximumDepth, maximumSteps: input.maximumSteps,
  inputEvent: input.inputEvent, kernels: snapshotKernels(input.kernels)
})

/** Resolve every descendant against one snapshot before the first dispatch. */
const prepareComposedDispatch = (runtime: CanonicalAtomV2DurableRuntime["Type"], captured: ReturnType<typeof captureComposedScope>) =>
  Effect.gen(function* () {
    const { programUid, maximumDepth, maximumSteps, inputEvent, kernels } = captured
    if (!Number.isSafeInteger(maximumDepth) || maximumDepth < 0 || maximumDepth > HSWM_COMPOSED_SEMANTIC_PROGRAM_MAX_DEPTH ||
      !Number.isSafeInteger(maximumSteps) || maximumSteps < 1 || maximumSteps > HSWM_SEMANTIC_PROGRAM_MAX_STEPS) {
      return yield* Effect.fail(failure("COMPOSITION_LIMIT", "invalid host depth or dispatch budget"))
    }
    if (inputEvent !== undefined && (typeof inputEvent !== "string" || inputEvent.length < 1 || inputEvent.length > 8_192)) {
      return yield* Effect.fail(failure("CONTENT_INVALID", "composed episode input is outside the event bound"))
    }
    const state = yield* runtime.snapshot
    const root = yield* resolveCurrentSemanticAtom(state.canonical.atoms, programUid)
    const plan = yield* planSemanticComposition(runtime, state, root, maximumDepth, maximumSteps)
    const stateRevision = state.canonical.revision
    const bound = yield* Effect.forEach(plan, item => Effect.gen(function* () {
      const { kernelId, target, event: stepEvent } = item.step
      const event = inputEvent === undefined ? stepEvent : JSON.stringify({
        contract: "hswm-composed-episode-event/v1", stepEvent, inputEvent
      })
      if (event.length > 8_192) return yield* Effect.fail(failure("CONTENT_INVALID", "combined leaf event is outside the event bound"))
      const cell = Object.hasOwn(kernels, kernelId) ? kernels[kernelId] : undefined
      if (cell === undefined) return yield* Effect.fail(failure("CONTENT_INVALID", `caller registry lacks composed kernel: ${kernelId}`))
      const frame = yield* readLlmSemanticFrame(runtime, target.atomUid, event)
      if (!sameKey(frame.relation.key, target) || frame.stateRevision !== stateRevision) {
        return yield* Effect.fail(failure("PROGRAM_NOT_CURRENT", "canonical state changed while preparing composed execution"))
      }
      const owners = Object.freeze([...new Set([...item.ancestry.map(entry => entry.owner), frame.relation.owner, ...frame.roles.map(role => role.owner)])])
      return { ...item, cell, event, owners, frameSha256: frame.frameSha256, frameContentSha256: contextHash(frame) }
    }))
    return { root: ancestor(root), stateRevision, bound }
  })

const checkComposedSnapshot = (runtime: CanonicalAtomV2DurableRuntime["Type"], stateRevision: number) =>
  runtime.snapshot.pipe(Effect.flatMap(actual => actual.canonical.revision === stateRevision
      ? Effect.void
      : Effect.fail(failure("PROGRAM_NOT_CURRENT", "canonical state changed during composed execution"))))

type PreparedComposedDispatch = Effect.Effect.Success<ReturnType<typeof prepareComposedDispatch>>
const projectComposedScope = ({ root, stateRevision, bound }: PreparedComposedDispatch) => {
  const scope = Object.freeze({
    contract: "hswm-composed-program-scope/v1" as const, root, stateRevision,
    leaves: Object.freeze(bound.map(({ path, ancestry, owners, step, frameSha256, cell }) => Object.freeze({
      path, ancestry, owners, target: step.target, frameSha256, kernelId: step.kernelId,
      kernelSha256: contextHash(cell), requestedOutputTokens: cell.max_tokens
    })))
  }) satisfies ComposedSemanticProgramScope
  return { scope, scopeSha256: contextHash(scope) }
}

/** Describe the exact paths and participants without dispatching any leaf. */
export const describeComposedSemanticProgramScope = (input: ComposedScopeInput) => {
  const captured = captureComposedScope(input)
  return Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const prepared = yield* prepareComposedDispatch(runtime, captured)
    yield* checkComposedSnapshot(runtime, prepared.stateRevision)
    return projectComposedScope(prepared)
  })
}

const checkComposedAuthorization = (prepared: PreparedComposedDispatch, authorization: ComposedSemanticProgramAuthorization) =>
  Either.gen(function* () {
    const { scope, scopeSha256 } = projectComposedScope(prepared)
    const deny = (detail: string) => Either.left(failure("COMPOSITION_SCOPE_DENIED", detail))
    if (authorization.scopeSha256 !== scopeSha256) return yield* deny("Host authorization differs from the exact composed scope")
    const grantKey = (owner: string, path: readonly string[]) => JSON.stringify([owner, path])
    const grants = new Map(authorization.grants.map(grant => [grantKey(grant.owner, grant.path), grant.maximumOutputTokens]))
    if (grants.size !== authorization.grants.length) return yield* deny("Duplicate owner and leaf path grant")
    for (const leaf of scope.leaves) {
      for (const owner of leaf.owners) {
        const key = grantKey(owner, leaf.path)
        const budget = grants.get(key)
        if (budget === undefined || !Number.isSafeInteger(budget) || budget < 1 ||
            !Number.isSafeInteger(leaf.requestedOutputTokens) || leaf.requestedOutputTokens < 1 || budget < leaf.requestedOutputTokens) {
          return yield* deny("A leaf is outside its owner and path grant or output budget")
        }
        grants.delete(key)
      }
    }
    if (grants.size > 0) return yield* deny("Host grants contain paths outside the composed scope")
    return { scope, scopeSha256 }
  })

const ancestorSchema = Schema.Struct({ key: CanonicalAtomV2KeySchema, owner: Schema.NonEmptyString, content: CanonicalAtomV2ContentSchema })
const leafReceiptFields = {
  path: Schema.Array(Schema.NonEmptyString).pipe(Schema.minItems(1), Schema.maxItems(HSWM_COMPOSED_SEMANTIC_PROGRAM_MAX_DEPTH + 1)),
  ancestry: Schema.Array(ancestorSchema).pipe(Schema.minItems(1), Schema.maxItems(HSWM_COMPOSED_SEMANTIC_PROGRAM_MAX_DEPTH + 1)),
  target: CanonicalAtomV2KeySchema
}
const continuationReceipt = Schema.Struct({
  contract: Schema.Literal("hswm-composed-program-failure/v1"), phase: Schema.Literal("LEAF"),
  root: ancestorSchema, stateRevision: Schema.Number, plannedLeaves: Schema.Number, scopeSha256: Schema.String,
  completed: Schema.Array(Schema.Struct({ ...leafReceiptFields, traceContent: CanonicalAtomV2ContentSchema })).pipe(Schema.maxItems(HSWM_SEMANTIC_PROGRAM_MAX_STEPS)),
  failedLeaf: Schema.Struct({ ...leafReceiptFields, transport: Schema.Literal("NOT_HANDED_TO_TRANSPORT") }),
  tokenBudget: Schema.optional(Schema.Struct({
    maximumTokens: Schema.Number, meterId: Schema.String, reservedTokens: Schema.Number,
    reservations: Schema.Array(Schema.Struct({ wireContent: CanonicalAtomV2ContentSchema, inputTokens: Schema.Number }))
      .pipe(Schema.maxItems(HSWM_SEMANTIC_PROGRAM_MAX_STEPS))
  }))
})
type LeafAddress = Pick<ComposedSemanticProgramTrace, "path" | "ancestry" | "target">
const sameAncestor = (a: SemanticProgramAncestor, b: SemanticProgramAncestor) =>
  sameKey(a.key, b.key) && a.owner === b.owner && a.content.mediaType === b.content.mediaType &&
  a.content.byteLength === b.content.byteLength && a.content.sha256 === b.content.sha256
const matchesLeaf = (recorded: LeafAddress, planned: PreparedComposedDispatch["bound"][number]) =>
  contextHash(recorded.path) === contextHash(planned.path) && sameKey(recorded.target, planned.step.target) &&
  recorded.ancestry.length === planned.ancestry.length &&
  recorded.ancestry.every((entry, index) => sameAncestor(entry, planned.ancestry[index]!))

const refuseContinuation = (detail: string) => failure("COMPOSITION_CONTINUATION_REFUSED", detail)
const denyTokenBudget = (detail: string) => failure("COMPOSITION_TOKEN_BUDGET_DENIED", detail)
const countWireTokens = (budget: ComposedTokenBudget, body: Uint8Array) => Effect.gen(function* () {
  if (body.byteLength < 1 || body.byteLength > 1048576) return yield* Effect.fail(denyTokenBudget("Transport body is outside the metering bound"))
  const measured = yield* Effect.either(Effect.try(() => budget.countInputTokens(Uint8Array.from(body))).pipe(Effect.flatten))
  if (Either.isLeft(measured) || !Number.isSafeInteger(measured.right) || measured.right < 1) {
    return yield* Effect.fail(denyTokenBudget("Host input-token count is unavailable or invalid"))
  }
  return measured.right
})

const restoreCompleted = (runtime: CanonicalAtomV2DurableRuntime["Type"], prepared: PreparedComposedDispatch,
  scopeSha256: string, receipt: CanonicalAtomV2["content"], budget?: ComposedTokenBudget) => Effect.gen(function* () {
  if (receipt.mediaType !== HSWM_COMPOSED_PROGRAM_FAILURE_MEDIA_TYPE || receipt.byteLength < 1 || receipt.byteLength > 262144) {
    return yield* Effect.fail(refuseContinuation("Expected a bounded stored composition failure receipt"))
  }
  const raw = yield* runtime.readContent(receipt)
  const parsed = yield* parseJson(new TextDecoder().decode(raw)).pipe(
    Effect.mapError(() => refuseContinuation("Invalid composition failure receipt JSON")))
  const record = yield* Schema.decodeUnknownEither(continuationReceipt)(parsed).pipe(
    Either.mapLeft(() => refuseContinuation("Continuation requires a scoped failure before the next transport handoff")))
  const next = prepared.bound[record.completed.length]
  if (record.scopeSha256 !== scopeSha256 || record.stateRevision !== prepared.stateRevision ||
      record.plannedLeaves !== prepared.bound.length || !sameAncestor(record.root, prepared.root) ||
      !next || !matchesLeaf(record.failedLeaf, next)) {
    return yield* Effect.fail(refuseContinuation("Stored failure does not bind the current scope and next leaf"))
  }
  const savedBudget = record.tokenBudget
  if (Boolean(savedBudget) !== Boolean(budget) ||
      (savedBudget && budget && (savedBudget.meterId !== budget.meterId || savedBudget.maximumTokens !== budget.maximumTokens ||
        savedBudget.reservations.length !== record.completed.length))) {
    return yield* Effect.fail(refuseContinuation("Continuation requires the same metering configuration and complete reservations"))
  }
  let reservedTokens = 0
  const reservations: ComposedTokenReservation[] = []
  const seen = new Set<string>()
  const traces = yield* Effect.forEach(record.completed, (item, index) => Effect.gen(function* () {
    const planned = prepared.bound[index]!
    if (!matchesLeaf(item, planned) || seen.has(item.traceContent.sha256)) {
      return yield* Effect.fail(refuseContinuation("Stored completion prefix changed order, scope or trace identity"))
    }
    seen.add(item.traceContent.sha256)
    const saved = savedBudget?.reservations[index]
    let wireBody: Uint8Array | undefined
    if (saved && budget) {
      if (saved.wireContent.mediaType !== tokenWireMediaType) return yield* Effect.fail(refuseContinuation("Invalid metered request media type"))
      wireBody = yield* runtime.readContent(saved.wireContent)
      const count = yield* countWireTokens(budget, wireBody).pipe(
        Effect.mapError(() => refuseContinuation("Stored request token reservation cannot be measured")))
      reservedTokens += count + planned.cell.max_tokens
      if (count !== saved.inputTokens || !Number.isSafeInteger(reservedTokens) || reservedTokens > budget.maximumTokens) {
        return yield* Effect.fail(refuseContinuation("Stored input-token reservation differs from the exact request"))
      }
      reservations.push(Object.freeze({ inputTokens: count, wireContent: Object.freeze({ ...saved.wireContent }) }))
    }
    const trace = yield* readLlmSemanticTraceForFrame(runtime, item.traceContent, {
      target: planned.step.target, event: planned.event, cell: planned.cell,
      frameSha256: planned.frameSha256, frameContentSha256: planned.frameContentSha256, ...(wireBody ? { wireBody } : {})
    }).pipe(Effect.mapError(() => refuseContinuation("Stored leaf trace does not verify against the current plan")))
    return Object.freeze({ path: planned.path, ancestry: planned.ancestry, target: planned.step.target, trace })
  }))
  if (savedBudget && savedBudget.reservedTokens !== reservedTokens) {
    return yield* Effect.fail(refuseContinuation("Stored total token reservation differs from the verified prefix"))
  }
  return { traces, reservations, reservedTokens }
})

const runComposed = (input: RunComposedSemanticProgramInput, retainFailure: boolean, authorization?: ComposedSemanticProgramAuthorization,
  revalidateLeaf?: ComposedLeafAuthorizationCheck, continuation?: { readonly receipt: CanonicalAtomV2["content"]; readonly claim: ComposedContinuationClaim },
  budget?: ComposedTokenBudget) => {
  const captured = captureComposedScope(input)
  const { http } = input
  return Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const prepared = yield* prepareComposedDispatch(runtime, captured)
    const { root, stateRevision, bound } = prepared
    const approved = authorization ? yield* checkComposedAuthorization(prepared, authorization) : null
    if (budget && (!Number.isSafeInteger(budget.maximumTokens) || budget.maximumTokens < 1 ||
        typeof budget.meterId !== "string" || budget.meterId.length < 1 || budget.meterId.length > 256)) {
      return yield* Effect.fail(denyTokenBudget("Invalid composed token budget or meter identity"))
    }
    const stableState = checkComposedSnapshot(runtime, stateRevision)
    const traces: Array<ComposedSemanticProgramTrace> = []
    const reservations: ComposedTokenReservation[] = []
    let reservedTokens = 0
    const budgetRecord = () => budget ? { tokenBudget: Object.freeze({ maximumTokens: budget.maximumTokens,
      meterId: budget.meterId, reservedTokens, reservations: Object.freeze([...reservations]) }) } : {}
    if (continuation) {
      if (approved === null) return yield* Effect.fail(refuseContinuation("Continuation requires the current scoped authorization"))
      const prefix = yield* restoreCompleted(runtime, prepared, approved.scopeSha256, continuation.receipt, budget)
      const claimed = yield* Effect.either(Effect.try(() => continuation.claim({
        scopeSha256: approved.scopeSha256, receipt: continuation.receipt
      })).pipe(Effect.flatten))
      if (Either.isLeft(claimed) || claimed.right !== true) {
        return yield* Effect.fail(refuseContinuation("Host did not grant the single continuation claim"))
      }
      traces.push(...prefix.traces)
      reservations.push(...prefix.reservations)
      reservedTokens = prefix.reservedTokens
    }
    const startingLeaf = traces.length
    const failExecution = (original: ComposedLeafFailure, failedLeaf: ComposedFailedLeaf | null) => Effect.gen(function* () {
      if (!retainFailure) return yield* Effect.fail(original)
      const record = Object.freeze({
        contract: "hswm-composed-program-failure/v1" as const,
        root, stateRevision, plannedLeaves: bound.length,
        ...(approved ? { scopeSha256: approved.scopeSha256 } : {}),
        ...(continuation ? { continuedFrom: continuation.receipt.sha256 } : {}),
        ...budgetRecord(),
        completed: Object.freeze(traces.map(({ path, ancestry, target, trace }) =>
          Object.freeze({ path, ancestry, target, traceContent: Object.freeze({ ...trace.traceContent }) }))),
        phase: failedLeaf === null ? "FINAL_STATE_CHECK" as const : "LEAF" as const, failedLeaf,
        failureTag: original._tag, failureCode: "code" in original && typeof original.code === "string" ? original.code : null
      }) satisfies ComposedProgramFailureRecord
      const saved = yield* Effect.either(runtime.stageContent(HSWM_COMPOSED_PROGRAM_FAILURE_MEDIA_TYPE,
        new TextEncoder().encode(JSON.stringify(record))))
      return yield* Effect.fail(new ComposedSemanticProgramFailure({
        original, record, receipt: Either.isRight(saved) ? Object.freeze({ ...saved.right }) : null
      }))
    })
    for (const [index, { path, ancestry, step, cell, event, frameSha256 }] of bound.entries()) {
      if (index < startingLeaf) continue
      let transport: ComposedLeafTransportState = "NOT_HANDED_TO_TRANSPORT"
      let handoffFailure: ComposedLeafFailure | undefined
      const stopAtHandoff = (original: ComposedLeafFailure) => {
        handoffFailure = original
        return Effect.fail(new AdaptiveExecutorError({ code: "HTTP_FAILED", detail: "Composed leaf stopped before transport" }))
      }
      const leafHttp: AdaptiveHttpClientShape = retainFailure ? { postJson: request => Effect.gen(function* () {
        let reservation: ComposedTokenReservation | undefined
        let nextTotal = reservedTokens
        if (budget) {
          const measured = yield* Effect.either(countWireTokens(budget, request.body))
          if (Either.isLeft(measured)) return yield* stopAtHandoff(measured.left)
          nextTotal += measured.right + cell.max_tokens
          if (!Number.isSafeInteger(nextTotal) || nextTotal > budget.maximumTokens) {
            return yield* stopAtHandoff(denyTokenBudget("Next leaf reservation exceeds the composed token budget"))
          }
          const saved = yield* Effect.either(runtime.stageContent(tokenWireMediaType, request.body))
          if (Either.isLeft(saved)) return yield* stopAtHandoff(saved.left)
          reservation = Object.freeze({ inputTokens: measured.right, wireContent: Object.freeze({ ...saved.right }) })
        }
        if (approved && revalidateLeaf) {
          const active = yield* Effect.either(Effect.try(() => revalidateLeaf({
            scopeSha256: approved.scopeSha256, leaf: approved.scope.leaves[index]!
          })).pipe(Effect.flatten))
          if (Either.isLeft(active) || active.right !== true) {
            return yield* stopAtHandoff(failure("COMPOSITION_SCOPE_DENIED", "Host leaf permission is no longer confirmed at handoff"))
          }
        }
        if (budget || approved && revalidateLeaf) {
          const current = yield* Effect.either(stableState)
          if (Either.isLeft(current)) return yield* stopAtHandoff(current.left)
        }
        if (reservation) {
          reservedTokens = nextTotal
          reservations.push(reservation)
        }
        transport = "HANDED_TO_TRANSPORT"
        return yield* http.postJson(request).pipe(Effect.tap(() => Effect.sync(() => { transport = "RESPONSE_RETURNED" })))
      }) } : http
      const execution = executeLlmSemanticRelation(runtime, step.target.atomUid, event, cell, leafHttp, frame =>
        frame.frameSha256 === frameSha256 && sameKey(frame.relation.key, step.target) && frame.stateRevision === stateRevision
          ? Either.right(undefined)
          : Either.left(new LlmSemanticRuntimeError({ code: "FRAME_STALE", detail: "composed leaf changed before dispatch" })))
      const result = yield* Effect.either(stableState.pipe(Effect.zipRight(execution)))
      if (Either.isLeft(result)) {
        return yield* failExecution(handoffFailure ?? result.left, Object.freeze({ path, ancestry, target: step.target, transport }))
      }
      traces.push(Object.freeze({ path, ancestry, target: step.target, trace: result.right }))
    }
    const final = yield* Effect.either(stableState)
    if (Either.isLeft(final)) return yield* failExecution(final.left, null)
    return Object.freeze({ root, stateRevision, traces: Object.freeze(traces),
      ...(continuation ? { continuedFrom: continuation.receipt.sha256 } : {}),
      ...budgetRecord(),
      completion: "ALL_STEPS_EXECUTED_WITHOUT_CANONICAL_STATE_DRIFT" as const }) satisfies ComposedSemanticProgramExecution
  })
}

/** Preserve the existing success and typed failure contract for ordinary callers. */
export const runComposedSemanticProgram = (input: RunComposedSemanticProgramInput) =>
  runComposed(input, false).pipe(Effect.mapError(error => error instanceof ComposedSemanticProgramFailure ? error.original : error))

/** Retain the completed trace prefix and the local transport boundary of a typed run failure. */
export const runComposedSemanticProgramWithEvidence = (input: RunComposedSemanticProgramInput) => runComposed(input, true)

const captureAuthorization = (authorization: ComposedSemanticProgramAuthorization) => ({
  scopeSha256: authorization.scopeSha256,
  grants: authorization.grants.map(grant => ({ ...grant, path: [...grant.path] }))
})
/** Dispatch only after all host-supplied owner and leaf-path grants validate. */
export const runScopedComposedSemanticProgram = (input: RunScopedComposedSemanticProgramInput) =>
  runComposed(input, true, captureAuthorization(input.authorization), input.revalidateLeaf, undefined,
    input.tokenBudget === undefined ? undefined : Object.freeze({ ...input.tokenBudget }))

/** Continue the untouched suffix under the identical scope and a one-use host claim. */
export const continueScopedComposedSemanticProgram = (input: ContinueScopedComposedSemanticProgramInput) =>
  runComposed(input, true, captureAuthorization(input.authorization), input.revalidateLeaf, {
    receipt: Object.freeze({ ...input.priorFailureReceipt }), claim: input.claimContinuation
  }, input.tokenBudget === undefined ? undefined : Object.freeze({ ...input.tokenBudget }))
