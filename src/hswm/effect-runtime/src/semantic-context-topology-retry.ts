/** Recompute an owner proposal after a disjoint commit, without rebasing writes. */
import { Effect, Schema } from "effect"
import type { CanonicalAtomV2DurableRuntime } from "./canonical-atom-v2-durable-runtime.js"
import { CanonicalAtomV2KeySchema, type CanonicalAtomV2Key } from "./canonical-atom-v2-schema.js"
import { ContextSpecSchema, contextError, contextHash, type ContextPlan } from "./semantic-context-domain.js"
import { prepareSemanticContext } from "./semantic-context-runtime.js"
import { prepareContextTopologyChange, TopologyChangeSchema } from "./semantic-context-topology-runtime.js"

type Runtime = CanonicalAtomV2DurableRuntime["Type"]
type Proposal = Effect.Effect.Success<ReturnType<typeof prepareContextTopologyChange>>
const digest = Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/))
const refusal = (detail: string) => contextError("TOPOLOGY_REPREPARE_REFUSED", detail)
export const TopologyRetrySchema = Schema.Struct({
  contract: Schema.Literal("hswm-context-topology-retry/v1"),
  journalLineageId: Schema.NonEmptyString, schemaSha256: digest, revision: Schema.Number.pipe(Schema.int(), Schema.nonNegative()),
  headSha256: digest, beforeSpec: ContextSpecSchema, beforeBindingsSha256: digest,
  change: TopologyChangeSchema, readKeys: Schema.Array(CanonicalAtomV2KeySchema), targetKeys: Schema.Array(CanonicalAtomV2KeySchema)
})

const sameLineage = (a: CanonicalAtomV2Key, b: CanonicalAtomV2Key) =>
  a.schemaVersion === b.schemaVersion && a.lineageId === b.lineageId && a.atomUid === b.atomUid
const keysFor = (proposal: Proposal) => ({
  readKeys: proposal.candidate.command.readSet,
  targetKeys: proposal.candidate.command.writes.map(atom => atom.key)
})

/** Capture the original journal head and exact proposal scope for an explicit later retry. */
export const prepareContextTopologyRetry = (runtime: Runtime, before: ContextPlan, raw: unknown) => Effect.gen(function* () {
  const change = yield* Schema.decodeUnknownEither(TopologyChangeSchema)(raw, { onExcessProperty: "error" }).pipe(
    Effect.mapError(() => refusal("Malformed topology change")))
  const proposal = yield* prepareContextTopologyChange(runtime, before, change)
  const observed = yield* runtime.snapshot
  if (observed.canonical.revision !== before.stateRevision ||
      proposal.candidate.command.expectedStateRevision !== before.stateRevision) {
    return yield* Effect.fail(refusal("Topology head moved during initial preparation"))
  }
  const retry: typeof TopologyRetrySchema.Type = {
    contract: "hswm-context-topology-retry/v1", journalLineageId: observed.journalLineageId,
    schemaSha256: observed.schema.content.sha256, revision: observed.canonical.revision, headSha256: observed.journalHead.sha256,
    beforeSpec: before.spec, beforeBindingsSha256: contextHash(before.bindings), change, ...keysFor(proposal)
  }
  return { proposal, retry, retrySha256: contextHash(retry) }
})

/** Check the original head in native history and rederive every review and
 * write at the current revision. Return a proposal for the ordinary owner CAS.
 */
export const reprepareContextTopologyChange = (runtime: Runtime, raw: unknown, expectedRetrySha256: string) => Effect.gen(function* () {
  const retry = yield* Schema.decodeUnknownEither(TopologyRetrySchema)(raw, { onExcessProperty: "error" }).pipe(
    Effect.mapError(() => refusal("Invalid topology retry witness")))
  if (contextHash(retry) !== expectedRetrySha256) return yield* Effect.fail(refusal("Topology retry witness differs from its expected digest"))
  const observed = yield* runtime.snapshot
  const revision = observed.canonical.revision
  if (retry.journalLineageId !== observed.journalLineageId || retry.schemaSha256 !== observed.schema.content.sha256 ||
      retry.revision > revision) return yield* Effect.fail(refusal("Topology retry does not belong to this journal scope"))

  const history = yield* runtime.history
  const latest = history.at(-1)
  if (revision === 0 ? history.length !== 0 :
    latest?.commit.stateRevision !== revision || latest.record.sha256 !== observed.journalHead.sha256) {
    return yield* Effect.fail(refusal("Topology journal advanced while reading its history"))
  }
  const sourceHead = retry.revision === revision ? observed.journalHead.sha256
    : retry.revision === 0 ? history[0]?.commit.predecessor.sha256
      : history.find(receipt => receipt.commit.stateRevision === retry.revision)?.record.sha256
  if (sourceHead !== retry.headSha256) return yield* Effect.fail(refusal("Original topology head is not in the recovered history"))
  const watched = [...retry.readKeys, ...retry.targetKeys]
  const later = history.filter(receipt => receipt.commit.stateRevision > retry.revision)
  if (later.some(receipt => receipt.commit.writeBindings.some(write => watched.some(key => sameLineage(write.key, key))))) {
    return yield* Effect.fail(refusal("An intervening commit touched a topology dependency or target"))
  }
  const before = yield* prepareSemanticContext(runtime, retry.beforeSpec)
  if (before.stateRevision !== revision || contextHash(before.bindings) !== retry.beforeBindingsSha256) {
    return yield* Effect.fail(refusal("Topology source bindings changed"))
  }
  const proposal = yield* prepareContextTopologyChange(runtime, before, retry.change)
  const currentScope = keysFor(proposal)
  if (contextHash(currentScope.readKeys) !== contextHash(retry.readKeys) ||
      contextHash(currentScope.targetKeys) !== contextHash(retry.targetKeys) ||
      proposal.candidate.command.expectedStateRevision !== revision) {
    return yield* Effect.fail(refusal("Reprepared topology has a different local scope"))
  }
  return { proposal, retrySha256: expectedRetrySha256, fromRevision: retry.revision, preparedRevision: revision,
    intervening: later.map(receipt => receipt.record.sha256), canonicalWrite: false as const }
})
