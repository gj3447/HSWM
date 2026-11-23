/** Effect shell for the bounded semantic-program data contract. */
import { Data, Effect, Either } from "effect"

import type { AdaptiveHttpClientShape } from "./adaptive-executor.js"
import { CanonicalAtomV2DurableRuntime, type CanonicalAtomV2DurableState } from "./canonical-atom-v2-durable-runtime.js"
import {
  executeLlmSemanticRelation, LlmSemanticRuntimeError, readLlmSemanticFrame,
  type LlmSemanticCell, type SemanticTrace
} from "./canonical-atom-v2-llm-semantic-runtime.js"
import { canonicalAtomV2KeyId, type CanonicalAtomV2, type CanonicalAtomV2Key } from "./canonical-atom-v2-schema.js"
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

const planComposition = (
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

/**
 * Resolve all composed and ordinary program revisions against one canonical
 * snapshot before dispatch. Every leaf uses the same semantic prediction
 * primitive and host registry as an ordinary program. Role paths and exact
 * ancestor descriptors distinguish repeated uses of one member program.
 */
const runComposed = (input: RunComposedSemanticProgramInput, retainFailure: boolean) => {
  const { programUid, maximumDepth, maximumSteps, http, inputEvent } = input
  const kernels = snapshotKernels(input.kernels)
  return Effect.gen(function* () {
    if (!Number.isSafeInteger(maximumDepth) || maximumDepth < 0 || maximumDepth > HSWM_COMPOSED_SEMANTIC_PROGRAM_MAX_DEPTH ||
      !Number.isSafeInteger(maximumSteps) || maximumSteps < 1 || maximumSteps > HSWM_SEMANTIC_PROGRAM_MAX_STEPS) {
      return yield* Effect.fail(failure("COMPOSITION_LIMIT", "invalid host depth or dispatch budget"))
    }
    if (inputEvent !== undefined && (typeof inputEvent !== "string" || inputEvent.length < 1 || inputEvent.length > 8_192)) {
      return yield* Effect.fail(failure("CONTENT_INVALID", "composed episode input is outside the event bound"))
    }
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const state = yield* runtime.snapshot
    const root = yield* resolveCurrentSemanticAtom(state.canonical.atoms, programUid)
    const plan = yield* planComposition(runtime, state, root, maximumDepth, maximumSteps)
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
      return { ...item, cell, event, frameSha256: frame.frameSha256 }
    }))
    const stableState = runtime.snapshot.pipe(Effect.flatMap(actual => actual.canonical.revision === stateRevision
      ? Effect.void
      : Effect.fail(failure("PROGRAM_NOT_CURRENT", "canonical state changed during composed execution"))))
    const traces: Array<ComposedSemanticProgramTrace> = []
    const failExecution = (original: ComposedLeafFailure, failedLeaf: ComposedFailedLeaf | null) => Effect.gen(function* () {
      if (!retainFailure) return yield* Effect.fail(original)
      const record = Object.freeze({
        contract: "hswm-composed-program-failure/v1" as const,
        root: ancestor(root), stateRevision, plannedLeaves: bound.length,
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
    for (const { path, ancestry, step, cell, event, frameSha256 } of bound) {
      let transport: ComposedLeafTransportState = "NOT_HANDED_TO_TRANSPORT"
      const leafHttp: AdaptiveHttpClientShape = retainFailure ? { postJson: request => Effect.suspend(() => {
        transport = "HANDED_TO_TRANSPORT"
        return http.postJson(request).pipe(Effect.tap(() => Effect.sync(() => { transport = "RESPONSE_RETURNED" })))
      }) } : http
      const execution = executeLlmSemanticRelation(runtime, step.target.atomUid, event, cell, leafHttp, frame =>
        frame.frameSha256 === frameSha256 && sameKey(frame.relation.key, step.target) && frame.stateRevision === stateRevision
          ? Either.right(undefined)
          : Either.left(new LlmSemanticRuntimeError({ code: "FRAME_STALE", detail: "composed leaf changed before dispatch" })))
      const result = yield* Effect.either(stableState.pipe(Effect.zipRight(execution)))
      if (Either.isLeft(result)) {
        return yield* failExecution(result.left, Object.freeze({ path, ancestry, target: step.target, transport }))
      }
      traces.push(Object.freeze({ path, ancestry, target: step.target, trace: result.right }))
    }
    const final = yield* Effect.either(stableState)
    if (Either.isLeft(final)) return yield* failExecution(final.left, null)
    return Object.freeze({ root: ancestor(root), stateRevision, traces: Object.freeze(traces),
      completion: "ALL_STEPS_EXECUTED_WITHOUT_CANONICAL_STATE_DRIFT" as const }) satisfies ComposedSemanticProgramExecution
  })
}

/** Preserve the existing success and typed failure contract for ordinary callers. */
export const runComposedSemanticProgram = (input: RunComposedSemanticProgramInput) =>
  runComposed(input, false).pipe(Effect.mapError(error => error instanceof ComposedSemanticProgramFailure ? error.original : error))

/** Retain the completed trace prefix and the local transport boundary of a typed run failure. */
export const runComposedSemanticProgramWithEvidence = (input: RunComposedSemanticProgramInput) => runComposed(input, true)
