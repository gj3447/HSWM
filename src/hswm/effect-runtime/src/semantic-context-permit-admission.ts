/** Bind a native learning proposal to an explicitly configured local Permit writer. */
import { createHash } from "node:crypto"
import { Data, Effect, Schema } from "effect"
import type { CanonicalAtomV2DurableRuntime } from "./canonical-atom-v2-durable-runtime.js"
import {
  evolveCanonicalAtomsV2, makeCanonicalAtomV2AcceptedReceipt, snapshotCanonicalAtomV2State
} from "./canonical-atom-v2-domain.js"
import {
  canonicalJsonBytes, canonicalJsonSha256
} from "./canonical-atom-v2-json.js"
import {
  describeCanonicalAtomV2StateJournalRecord, makeCanonicalAtomV2StateJournalCommit
} from "./canonical-atom-v2-state-journal.js"
import {
  makeLocalPermitCommitStore, type LocalPermitIssuer, type LocalPermitVerifierContext
} from "./canonical-atom-v2-local-permit-commit.js"
import type { CanonicalPermitHeadBinding } from "./canonical-atom-v2-permit-envelope.js"
import { CanonicalAtomV2ContentSchema, CanonicalAtomV2KeySchema, canonicalAtomV2KeyId } from "./canonical-atom-v2-schema.js"
import { prepareActivationLearning } from "./semantic-context-activation-runtime.js"
import { contextHash, type ContextPlan } from "./semantic-context-domain.js"
import type { ActivationProposal } from "./semantic-context-loop-runtime.js"
import { parseJson } from "./adaptive-domain.js"

type Runtime = CanonicalAtomV2DurableRuntime["Type"]
const feedbackMedia = "application/vnd.hswm.context-activation-feedback-v1+json"
const Feedback = Schema.Struct({
  contract: Schema.Literal("hswm-context-activation-feedback/v1"), traceContent: CanonicalAtomV2ContentSchema,
  reward: Schema.Number.pipe(Schema.between(0, 1)), observed: Schema.String, source: Schema.NonEmptyString,
  policyKey: CanonicalAtomV2KeySchema, executionId: Schema.NonEmptyString
})

export interface LocalActivationPermitPolicy {
  readonly owner: string
  readonly authorizationRef: string
  readonly scope: string
  readonly authorizer: string
  readonly keyPolicyVersion: string
  readonly revocationEpoch: number
  readonly lifetimeMilliseconds: number
}

export class ActivationPermitAdmissionError extends Data.TaggedError("ActivationPermitAdmissionError")<{
  readonly detail: string
}> {}

const invalid = (detail: string) => new ActivationPermitAdmissionError({ detail })
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const sameHead = (a: CanonicalPermitHeadBinding, b: CanonicalPermitHeadBinding) =>
  a.lineageId === b.lineageId && a.sequence === b.sequence &&
  a.stateDigest === b.stateDigest && a.recordDigest === b.recordDigest

/**
 * Host admission port for one initialized native graph. The caller supplies
 * the trusted verifier and the signer authorized for this scope. The local
 * Permit journal is published first. Its exact consumed intent can finish
 * the same native transition after an interruption between the two journals.
 */
export const makeLocalActivationPermitAdmission = (
  root: string, verifier: LocalPermitVerifierContext, signer: Pick<LocalPermitIssuer, "mintNonce" | "issue">,
  policy: LocalActivationPermitPolicy, clock: () => Date = () => new Date()
) => {
  const authority = Object.freeze({ ...policy })
  const permits = makeLocalPermitCommitStore(root, verifier, clock)
  const prepare = (runtime: Runtime, plan: ContextPlan, proposal: ActivationProposal) => Effect.gen(function* () {
    const received = proposal.candidate
    const { command: supplied } = received
    const suppliedAtom = supplied.writes[0]
    const feedbackContent = { ...proposal.outcomeContent }
    if (supplied.writes.length !== 1 || !suppliedAtom || suppliedAtom.kind !== "semantic_context_policy" ||
        suppliedAtom.responsibilityOwner !== authority.owner || supplied.authorizationRef !== authority.authorizationRef ||
        supplied.scope !== authority.scope || received.schemaContentSha256 !== runtime.schemaContent.content.sha256 ||
        canonicalAtomV2KeyId(suppliedAtom.key) !== canonicalAtomV2KeyId(proposal.policyKey) ||
        feedbackContent.mediaType !== feedbackMedia || feedbackContent.byteLength > 262144 ||
        feedbackContent.sha256 !== suppliedAtom.provenance.evidenceSha256)
      return yield* Effect.fail(invalid("Expected one owner-scoped native learning candidate and its exact feedback"))
    const targetKey = { ...suppliedAtom.key }
    const decidedAt = supplied.decidedAt
    const planSha256 = plan.planSha256
    const suppliedPolicySha256 = contextHash(proposal.policy)
    const proposalDigest = yield* canonicalJsonSha256(received)
    const raw = yield* runtime.readContent(feedbackContent)
    const feedback = yield* Schema.decodeUnknown(Feedback)(yield* parseJson(new TextDecoder().decode(raw)))
    const reproduced = yield* prepareActivationLearning(runtime, plan, {
      traceContent: feedback.traceContent, reward: feedback.reward, observed: feedback.observed, source: feedback.source
    }, { key: targetKey, owner: authority.owner, authorizationRef: authority.authorizationRef,
      scope: authority.scope, decidedAt })
    if (proposalDigest !== (yield* canonicalJsonSha256(reproduced.candidate)) ||
        reproduced.outcomeContent.sha256 !== feedbackContent.sha256 || contextHash(reproduced.policy) !== suppliedPolicySha256 ||
        plan.planSha256 !== planSha256)
      return yield* Effect.fail(invalid("Learning candidate differs from the exact native feedback replay"))
    // Predict and submit the same runtime-owned candidate, never a caller object
    // that can be replaced while a signer or journal operation is in flight.
    const candidate = reproduced.candidate
    const { command, writeBindings, schemaContentSha256 } = candidate
    const atom = command.writes[0]
    if (!atom) return yield* Effect.fail(invalid("Native learning replay did not produce its expected atom"))
    const executionIntentDigest = yield* canonicalJsonSha256({
      action: "native-activation-learn", proposalDigest, executionId: feedback.executionId,
      stepTraceSha256: feedback.traceContent.sha256, feedbackSha256: feedbackContent.sha256,
      planSha256,
      authority: { owner: authority.owner, authorizationRef: authority.authorizationRef, scope: authority.scope,
        authorizer: authority.authorizer, keyPolicyVersion: authority.keyPolicyVersion, revocationEpoch: authority.revocationEpoch }
    })

    const before = yield* runtime.snapshot
    const after = yield* evolveCanonicalAtomsV2(runtime.schema, before.canonical, command)
    const predicted = yield* makeCanonicalAtomV2StateJournalCommit(runtime.schema, {
      state: before.canonical, descriptor: before.journalHead, journalLineageId: before.journalLineageId, schema: before.schema
    }, makeCanonicalAtomV2AcceptedReceipt(command, before.canonical.revision, after.revision), writeBindings, [atom])
    const expectedRecord = yield* describeCanonicalAtomV2StateJournalRecord(predicted)
    const preStateBytes = yield* canonicalJsonBytes(snapshotCanonicalAtomV2State(before.canonical))
    const postStateBytes = yield* canonicalJsonBytes(snapshotCanonicalAtomV2State(after))
    const lineageId = "permit:" + before.journalLineageId
    const predecessor = { lineageId, stateDigest: sha256(preStateBytes), recordDigest: before.journalHead.sha256 }
    const successor = { lineageId, stateDigest: sha256(postStateBytes), recordDigest: expectedRecord.sha256 }
    return { candidate, schemaContentSha256, atom, feedback, feedbackSha256: feedbackContent.sha256, proposalDigest, executionIntentDigest,
      preStateBytes, postStateBytes, predecessor, successor, expectedRecord }
  })
  const signPrepared = (prepared: Effect.Effect.Success<ReturnType<typeof prepare>>, sequence: number) =>
    Effect.gen(function* () {
      const { schemaContentSha256, proposalDigest, executionIntentDigest, predecessor, successor, feedback, atom,
        preStateBytes, postStateBytes } = prepared
      const priorHead = { ...predecessor, sequence }
      const expectedNextHead = { ...successor, sequence: sequence + 1 }
      const transitionInvariantDigest = yield* canonicalJsonSha256({
        schemaContentSha256, proposalDigest, priorHead, expectedNextHead
      })
      const { nonceDigest } = yield* signer.mintNonce()
      const permitDigest = yield* canonicalJsonSha256({ executionIntentDigest, transitionInvariantDigest, nonceDigest,
        authorizer: authority.authorizer, authorizationRef: authority.authorizationRef, scope: authority.scope })
      const claims = { permitId: "permit:" + nonceDigest, executionId: feedback.executionId, executionIntentDigest,
        permitDigest, proposalDigest, transitionInvariantDigest, priorHead, expectedNextHead,
        target: { schemaVersion: atom.key.schemaVersion, lineageId: atom.key.lineageId, atomUid: atom.key.atomUid },
        expectedRevision: "revision:" + feedback.policyKey.revisionId, candidateRevision: "revision:" + atom.key.revisionId,
        authorizationRef: authority.authorizationRef, scope: authority.scope, nonceDigest, linearizationIndex: expectedNextHead.sequence }
      const signed = yield* signer.issue(claims, authority.lifetimeMilliseconds)
      return { envelopeBytes: signed.envelopeBytes, preStateBytes, postStateBytes,
        expectedBindings: { ...claims, authorizer: authority.authorizer, keyPolicyVersion: authority.keyPolicyVersion,
          revocationEpoch: authority.revocationEpoch } }
    })
  const requirePredecessor = (runtime: Runtime, prepared: Effect.Effect.Success<ReturnType<typeof prepare>>) =>
    Effect.gen(function* () {
      const current = yield* runtime.snapshot
      if (current.journalHead.sha256 !== prepared.predecessor.recordDigest || current.schema.content.sha256 !== prepared.schemaContentSha256)
        return yield* Effect.fail(invalid("Native predecessor changed before applying this exact Permit"))
    })
  const prepareSignedRequest = (runtime: Runtime, plan: ContextPlan, proposal: ActivationProposal, sequence: number) =>
    Effect.gen(function* () {
      const prepared = yield* prepare(runtime, plan, proposal)
      const signed = yield* signPrepared(prepared, sequence)
      yield* requirePredecessor(runtime, prepared)
      return signed
    })
  const admit = (runtime: Runtime, plan: ContextPlan, proposal: ActivationProposal) => Effect.gen(function* () {
    const prepared = yield* prepare(runtime, plan, proposal)
    const { predecessor, successor, executionIntentDigest, expectedRecord, feedback, feedbackSha256 } = prepared
    const history = yield* permits.recover()
    const previous = history.commits.at(-1)
    const pending = previous !== undefined &&
      sameHead(previous.priorHead, { ...predecessor, sequence: previous.priorHead.sequence }) &&
      sameHead(previous.expectedNextHead, { ...successor, sequence: previous.priorHead.sequence + 1 }) &&
      previous.executionIntentDigest === executionIntentDigest
    const permit = pending ? previous : yield* Effect.gen(function* () {
      const sequence = history.head?.sequence ?? 0
      if (history.head !== null && !sameHead(history.head, { ...predecessor, sequence }))
        return yield* Effect.fail(invalid("Native head differs from the local Permit frontier for this exact intent"))
      const signed = yield* signPrepared(prepared, sequence)
      yield* requirePredecessor(runtime, prepared)
      return yield* permits.commit(signed)
    })
    yield* requirePredecessor(runtime, prepared)
    const committed = yield* runtime.submit(prepared.candidate)
    if (committed.receipt.record.sha256 !== expectedRecord.sha256 || committed.state.journalHead.sha256 !== expectedRecord.sha256)
      return yield* Effect.fail(invalid("Native commit does not match the exact Permit successor"))
    return { committed, permit, stepTraceSha256: feedback.traceContent.sha256, feedbackSha256,
      consumption: pending ? "RECOVERED_CONSUMPTION" as const : "NEW_CONSUMPTION" as const }
  })
  return { admit, prepareSignedRequest, recoverPermits: permits.recover }
}
