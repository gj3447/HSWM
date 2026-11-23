/** Form a bounded local member proposal. Native admission and leaf grants own execution. */
import { Effect, Either, Schema } from "effect"
import { parseJson } from "./adaptive-domain.js"
import type { CanonicalAtomV2DurableRuntime } from "./canonical-atom-v2-durable-runtime.js"
import { describeCanonicalAtomV2Envelope, makeCanonicalAtomV2ContentBoundInput } from "./canonical-atom-v2-content-bound.js"
import {
  CanonicalAtomV2KeySchema, canonicalAtomV2KeyId, HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION,
  HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION, HSWM_SUPERSEDES_REFERENCE_ROLE, HSWM_SUPERSEDES_REFERENCE_TYPE,
  type CanonicalAtomV2, type CanonicalAtomV2Key
} from "./canonical-atom-v2-schema.js"
import {
  HSWM_COMPOSED_SEMANTIC_PROGRAM_MEDIA_TYPE, HSWM_COMPOSED_SEMANTIC_PROGRAM_REFERENCE, HSWM_COMPOSED_PROGRAM_FORMATION_REFERENCE,
  HSWM_COMPOSED_SEMANTIC_PROGRAM_MAX_DEPTH, HSWM_SEMANTIC_PROGRAM_MAX_STEPS, HSWM_SEMANTIC_PROGRAM_KIND,
  SEMANTIC_COALITION_BINDING, SEMANTIC_COALITION_OFFER_KIND, resolveCurrentSemanticAtom, SemanticProgramError
} from "./canonical-atom-v2-semantic-program.js"
import { planSemanticComposition } from "./canonical-atom-v2-semantic-program-runtime.js"
import { contextHash, contextJson } from "./semantic-context-domain.js"

export const SEMANTIC_COALITION_OFFER_MEDIA = "application/vnd.hswm.semantic-coalition-offer-v1+json"
export { SEMANTIC_COALITION_BINDING, SEMANTIC_COALITION_OFFER_KIND }
const ReceiptMedia = "application/vnd.hswm.semantic-coalition-formation-v2+json"
const maximumOffers = 16
const role = Schema.String.pipe(Schema.pattern(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/))
const reservation = Schema.Number.pipe(Schema.int(), Schema.between(1, 4096))
const OfferSchema = Schema.Struct({ contract: Schema.Literal("hswm-semantic-coalition-offer/v1"), role, reservation })
const FormationSchema = Schema.Struct({ context: CanonicalAtomV2KeySchema,
  roles: Schema.Array(role).pipe(Schema.minItems(3), Schema.maxItems(4), Schema.filter(xs => new Set(xs).size === xs.length)),
  maximumReservation: Schema.Number.pipe(Schema.int(), Schema.between(0, 16384)),
  maximumSteps: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, HSWM_SEMANTIC_PROGRAM_MAX_STEPS))),
  target: Schema.Struct({ key: CanonicalAtomV2KeySchema, owner: Schema.NonEmptyString, authorizationRef: Schema.NonEmptyString,
    scope: Schema.NonEmptyString, decidedAt: Schema.String.pipe(Schema.pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)) })
})

type Runtime = CanonicalAtomV2DurableRuntime["Type"]
type CoalitionOption = { readonly memberId: string; readonly reservation: number; readonly steps: number }
type Offer = CoalitionOption & { readonly atom: CanonicalAtomV2; readonly member: CanonicalAtomV2; readonly role: string }
const same = (a: CanonicalAtomV2Key, b: CanonicalAtomV2Key) => canonicalAtomV2KeyId(a) === canonicalAtomV2KeyId(b)
const invalid = (detail: string) => new SemanticProgramError({ code: "CONTENT_INVALID", detail })
const utf8 = new TextEncoder()

/** Formation bounds the input to 16 offers across at most four roles, hence at most 256 tuples. */
export const selectCoalitionMembers = <T extends CoalitionOption>(groups: ReadonlyArray<ReadonlyArray<T>>, maximumReservation: number, maximumSteps: number) => {
  const choices = groups.reduce<ReadonlyArray<ReadonlyArray<T>>>(
    (prefixes, group) => prefixes.flatMap(prefix => group.map(offer => [...prefix, offer])), [[]])
  let best: { members: ReadonlyArray<T>; reservation: number; steps: number } | null = null
  for (const members of choices) {
    if (new Set(members.map(offer => offer.memberId)).size !== members.length) continue
    const reservation = members.reduce((sum, offer) => sum + offer.reservation, 0)
    const steps = members.reduce((sum, offer) => sum + offer.steps, 0)
    if (reservation <= maximumReservation && steps <= maximumSteps && (best === null || reservation < best.reservation))
      best = { members, reservation, steps }
  }
  return best
}

export const prepareSemanticCoalition = (runtime: Runtime, raw: unknown) => Effect.gen(function* () {
  const input = yield* Schema.decodeUnknown(FormationSchema)(raw, { onExcessProperty: "error" })
  const maximumSteps = input.maximumSteps ?? HSWM_SEMANTIC_PROGRAM_MAX_STEPS
  const snapshot = yield* runtime.snapshot
  const state = snapshot.canonical
  const context = yield* resolveCurrentSemanticAtom(state.atoms, input.context.atomUid)
  if (!same(context.key, input.context)) return yield* Effect.fail(invalid("The coalition context revision is stale"))
  const offers: Offer[] = []
  const memberSteps = new Map<string, number | null>()
  const contextRef = (ref: CanonicalAtomV2["references"][number]) =>
    ref.referenceType === SEMANTIC_COALITION_BINDING && ref.role === "context" && same(ref.target, context.key)
  const uids = [...new Set(state.atoms.filter(atom => atom.kind === SEMANTIC_COALITION_OFFER_KIND &&
    atom.references.some(contextRef)).map(atom => atom.key.atomUid))].sort()
  let currentOffers = 0
  for (const uid of uids) {
    const atom = yield* resolveCurrentSemanticAtom(state.atoms, uid)
    if (atom.kind !== SEMANTIC_COALITION_OFFER_KIND) return yield* Effect.fail(invalid("An offer lineage changed kind"))
    if (!atom.references.some(contextRef)) continue
    currentOffers += 1
    if (currentOffers > maximumOffers) return yield* Effect.fail(invalid("Local coalition offer limit exceeded"))
    const refs = atom.references.filter(ref => ref.referenceType !== HSWM_SUPERSEDES_REFERENCE_TYPE)
    const memberRef = refs.find(ref => ref.referenceType === SEMANTIC_COALITION_BINDING && ref.role === "member")
    if (refs.length !== 2 || !memberRef || atom.content.mediaType !== SEMANTIC_COALITION_OFFER_MEDIA || atom.content.byteLength > 4096)
      return yield* Effect.fail(invalid("Invalid owner-bound coalition offer"))
    const bytes = yield* runtime.readContent(atom.content)
    const value = yield* Effect.try({ try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes), catch: () => invalid("Coalition offer is not UTF-8") })
    const data = yield* Schema.decodeUnknown(OfferSchema)(yield* parseJson(value), { onExcessProperty: "error" })
    if (!input.roles.includes(data.role)) continue
    const member = yield* resolveCurrentSemanticAtom(state.atoms, memberRef.target.atomUid)
    if (!same(member.key, memberRef.target)) continue
    if (member.kind !== HSWM_SEMANTIC_PROGRAM_KIND || member.responsibilityOwner !== atom.responsibilityOwner)
      return yield* Effect.fail(invalid("Coalition member must be offered by its program owner"))
    const memberId = canonicalAtomV2KeyId(member.key)
    if (!memberSteps.has(memberId)) {
      const plan = yield* Effect.either(planSemanticComposition(runtime, snapshot, member,
        HSWM_COMPOSED_SEMANTIC_PROGRAM_MAX_DEPTH - 1, HSWM_SEMANTIC_PROGRAM_MAX_STEPS))
      if (Either.isLeft(plan)) {
        if (plan.left._tag !== "SemanticProgramError" ||
          (plan.left.code !== "TARGET_NOT_CURRENT" && plan.left.code !== "COMPOSITION_LIMIT")) return yield* Effect.fail(plan.left)
        memberSteps.set(memberId, null)
      } else memberSteps.set(memberId, plan.right.length)
    }
    const steps = memberSteps.get(memberId)
    if (steps !== undefined && steps !== null) offers.push({ atom, member, memberId, role: data.role, reservation: data.reservation, steps })
  }
  const groups = input.roles.map(role => offers.filter(offer => offer.role === role))
  const selected = selectCoalitionMembers(groups, input.maximumReservation, maximumSteps)
  if (!selected) return { status: "HELD" as const, missingRoles: input.roles.filter((_, index) => groups[index]!.length === 0),
    reason: groups.some(group => group.length === 0) ? "ROLE_UNAVAILABLE" as const : "NO_AFFORDABLE_DISTINCT_MEMBERS" as const }

  const target = input.target
  const previous = resolveCurrentSemanticAtom(state.atoms, target.key.atomUid)
  const predecessor = Either.isRight(previous) ? previous.right : null
  if ((Either.isLeft(previous) && previous.left.code !== "PROGRAM_MISSING") ||
      (predecessor === null ? target.key.revisionId !== 0 :
        predecessor.kind !== HSWM_SEMANTIC_PROGRAM_KIND || predecessor.content.mediaType !== HSWM_COMPOSED_SEMANTIC_PROGRAM_MEDIA_TYPE ||
        predecessor.responsibilityOwner !== target.owner || !same({ ...target.key, revisionId: target.key.revisionId - 1 }, predecessor.key)) ||
      offers.some(offer => offer.member.key.atomUid === target.key.atomUid))
    return yield* Effect.fail(invalid("Coalition target is not an independent current composition lineage"))
  const bindings = offers.map(offer => ({ offer: offer.atom.key, offerContent: offer.atom.content, member: offer.member.key,
    memberContent: offer.member.content, role: offer.role, reservation: offer.reservation, steps: offer.steps }))
  const receipt = { contract: "hswm-semantic-coalition-formation/v2", revision: state.revision, context: context.key, contextContent: context.content,
    roles: input.roles, maximumReservation: input.maximumReservation, reservationsAreDeclared: true, maximumSteps,
    offers: bindings, selected: selected.members.map(offer => offer.atom.key), reservation: selected.reservation, plannedSteps: selected.steps }
  const evidence = yield* runtime.stageContent(ReceiptMedia, utf8.encode(contextJson(receipt)))
  const content = yield* runtime.stageContent(HSWM_COMPOSED_SEMANTIC_PROGRAM_MEDIA_TYPE,
    utf8.encode(contextJson({ contract: "hswm-composed-semantic-program/v1", members: input.roles })))
  const atom: CanonicalAtomV2 = { _tag: "CanonicalAtomV2", contractVersion: HSWM_CANONICAL_ATOM_V2_CONTRACT_VERSION,
    key: target.key, kind: HSWM_SEMANTIC_PROGRAM_KIND, responsibilityOwner: target.owner, content, lifecycle: "ADMITTED",
    provenance: { mode: "DERIVATION", sourceRef: predecessor?.key ?? context.key, evidenceSha256: evidence.sha256 },
    references: [
      ...(predecessor ? [{ referenceType: HSWM_SUPERSEDES_REFERENCE_TYPE, role: HSWM_SUPERSEDES_REFERENCE_ROLE, target: predecessor.key }] : []),
      ...selected.members.map(offer => ({ referenceType: HSWM_COMPOSED_SEMANTIC_PROGRAM_REFERENCE, role: offer.role, target: offer.member.key })),
      { referenceType: HSWM_COMPOSED_PROGRAM_FORMATION_REFERENCE, role: "context", target: context.key },
      ...selected.members.map(offer => ({ referenceType: HSWM_COMPOSED_PROGRAM_FORMATION_REFERENCE, role: "offer", target: offer.atom.key }))
    ] }
  const keys = [context.key, ...offers.flatMap(offer => [offer.atom.key, offer.member.key]), ...(predecessor ? [predecessor.key] : [])]
  const candidate = makeCanonicalAtomV2ContentBoundInput(runtime.schemaContent.content.sha256, {
    _tag: "CommitCanonicalAtomsV2", contractVersion: HSWM_CANONICAL_TRANSITION_V2_CONTRACT_VERSION,
    transitionId: `semantic-coalition:${contextHash([target, evidence.sha256])}`, expectedStateRevision: state.revision,
    schemaVersion: target.key.schemaVersion, actorClaim: "semantic-coalition:owner-adapter", authorizationRef: target.authorizationRef,
    scope: target.scope, decidedAt: target.decidedAt, traceRef: null, readSet: [...new Map(keys.map(key => [canonicalAtomV2KeyId(key), key])).values()],
    writes: [atom], provenanceSha256: evidence.sha256
  }, [{ key: atom.key, payload: content, envelope: yield* describeCanonicalAtomV2Envelope(atom) }])
  return { status: "FORMED" as const, candidate, programKey: atom.key, receipt, evidence }
})
