#!/usr/bin/env node
/** One-request activation CLI. Proposals never grant canonical write authority. */
import { createHash } from "node:crypto"
import { join } from "node:path"
import { Effect, Either, Schema } from "effect"
import { canonicalJson } from "./adaptive-domain.js"
import { NativeAdaptiveHttpClient } from "./adaptive-executor.js"
import { canonicalJsonBytes, canonicalJsonSha256, decodeCanonicalJsonBytes } from "./canonical-atom-v2-json.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "./canonical-atom-v2-durable-runtime.js"
import { runArgvProcessMain, readNodeStdin, refuse } from "./effect-process-main.js"
import { decodeGeneralJsonBytes } from "./general-json-domain.js"
import { PosixFileSystem } from "./effect-posix-filesystem.js"
import { ContextSpecSchema, contextJson } from "./semantic-context-domain.js"
import { prepareSemanticContext } from "./semantic-context-runtime.js"
import { canonicalAtomV2StateJournalSlotName } from "./canonical-atom-v2-state-journal-file.js"
import { listRuleActivationUses, readRuleActivationRevision } from "./semantic-context-history-runtime.js"
import { RuleReviewSchema, readRuleReviewGraph } from "./semantic-context-rule-review.js"
import { withLocalActivationSession } from "./semantic-context-read-session.js"
import { readActivationHistory, readHistoricalExecution } from "./semantic-context-activation-history.js"
import { ActivationConfigSchema } from "./semantic-context-activation-domain.js"
import { ContextPresentationSchema } from "./semantic-context-presentation-domain.js"
import { FiniteExecutionGuardSchema } from "./semantic-context-finite-execution-domain.js"
import { CanonicalAtomV2KeySchema, CanonicalAtomV2ContentSchema } from "./canonical-atom-v2-schema.js"
import { TopologyChangeSchema, proposeContextRetirements, prepareContextTopologyChange, readContextTopology } from "./semantic-context-topology-runtime.js"
import { executeMatchedActivations, prepareMatchedActivationLearning, MatchedFeedbackSchema, MatchedModeSchema, ActivationInputSchema, ActivationFeedbackSchema, prepareActivationInitialization, prepareActivationLearning, selectContextActivation, assembleContextActivation, executeContextActivation } from "./semantic-context-activation-runtime.js"

const base = { contract: Schema.Literal("hswm-context-activation-cli/v1"), durableRoot: Schema.String.pipe(Schema.pattern(/^\//)),
  journalLineageId: Schema.NonEmptyString, schema: Schema.Unknown }
const scoped = { ...base, spec: ContextSpecSchema }
const pinned = { ...scoped, expectedPlanSha256: Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/)) }
const Request = Schema.Union(
  Schema.Struct({ ...pinned, action: Schema.Literal("rule-review-graph"), review: RuleReviewSchema }),
  Schema.Struct({ ...base, action: Schema.Literal("read-execution"), policyKey: CanonicalAtomV2KeySchema, traceContent: CanonicalAtomV2ContentSchema }),
  Schema.Struct({ ...base, action: Schema.Literal("history"), policyKey: CanonicalAtomV2KeySchema, ruleKey: Schema.optional(CanonicalAtomV2KeySchema) }),
  Schema.Struct({ ...base, action: Schema.Literal("history-uses"), policyKey: CanonicalAtomV2KeySchema,
    after: Schema.optional(Schema.String.pipe(Schema.pattern(/^[0-9a-f]{64}$/))) }),
  Schema.Struct({ ...pinned, action: Schema.Literal("history-graph"), decision: ActivationInputSchema, relationUid: Schema.NonEmptyString,
    usageContent: Schema.optional(CanonicalAtomV2ContentSchema) }),
  Schema.Struct({ ...scoped, action: Schema.Literal("prepare") }),
  Schema.Struct({ ...pinned, action: Schema.Literal("initialize"), config: ActivationConfigSchema, target: Schema.Unknown }),
  Schema.Struct({ ...pinned, action: Schema.Literal("execute-matched"), mode: MatchedModeSchema, decision: ActivationInputSchema, cell: Schema.Unknown }),
  Schema.Struct({ ...pinned, action: Schema.Literal("learn-matched"), feedback: MatchedFeedbackSchema, target: Schema.Unknown }),
  Schema.Struct({ ...pinned, action: Schema.Literal("learn"), feedback: ActivationFeedbackSchema, target: Schema.Unknown }),
  Schema.Struct({ ...pinned, action: Schema.Literal("select", "assemble"), decision: ActivationInputSchema }),
  Schema.Struct({ ...pinned, action: Schema.Literal("topology-propose"), basis: Schema.Unknown, maximumCandidates: Schema.Number }),
  Schema.Struct({ ...pinned, action: Schema.Literal("topology-change"), change: TopologyChangeSchema }),
  Schema.Struct({ ...scoped, action: Schema.Literal("topology-read"), topologyKey: CanonicalAtomV2KeySchema }),
  Schema.Struct({ ...pinned, action: Schema.Literal("execute"), decision: ActivationInputSchema, cell: Schema.Unknown, presentation: Schema.optional(ContextPresentationSchema), verification: Schema.optional(FiniteExecutionGuardSchema) })
)
export const contextActivationProcess = (raw: unknown) => Effect.gen(function* () {
  const request = yield* Schema.decodeUnknownEither(Request)(raw, { onExcessProperty: "error" }).pipe(Either.mapLeft(() => refuse("Invalid activation request; see --help")))
  const fs = yield* PosixFileSystem
  if ((yield* fs.identity(request.durableRoot, "activation-existing-store")).kind !== "DIRECTORY") return yield* Effect.fail(refuse("durableRoot must exist"))
  const schemaBytes = yield* canonicalJsonBytes(yield* decodeCanonicalJsonBytes(new TextEncoder().encode(contextJson(request.schema))))
  if (["history", "read-execution", "history-graph", "history-uses", "rule-review-graph"].includes(request.action)) {
    // Read commands must not bootstrap a missing journal or schema binding.
    const hash = createHash("sha256").update(schemaBytes).digest("hex")
    const version = yield* Schema.decodeUnknownEither(Schema.Struct({schemaVersion:Schema.String}))(request.schema)
    const binding = yield* canonicalJsonSha256(version)
    for (const folder of ["objects", "schema-bindings", "journal-objects", "journal-slots"]) {
      if ((yield* fs.identity(join(request.durableRoot, folder), "history-existing-store")).kind !== "DIRECTORY")
        return yield* Effect.fail(refuse("History requires an existing native store"))
    }
    for (const [folder, name] of [["objects", hash], ["schema-bindings", binding],
      ["journal-slots", canonicalAtomV2StateJournalSlotName(request.journalLineageId, hash, 0)]] as const) {
      if ((yield* fs.identity(join(request.durableRoot, folder, name), "history-existing-store")).kind !== "FILE")
        return yield* Effect.fail(refuse("History requires the exact existing schema and lineage"))
    }
  }
  return yield* Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    if (request.action === "history-uses") return yield* listRuleActivationUses(runtime,request.durableRoot,request.policyKey,request.after)
    if (request.action === "read-execution") return yield* readHistoricalExecution(runtime, request.policyKey, request.traceContent)
    if (request.action === "history") return yield* readActivationHistory(runtime, request.durableRoot, request.policyKey, request.ruleKey)
    if (request.action === "topology-read") return yield* readContextTopology(runtime, request.topologyKey, request.spec.event)
    const plan = yield* prepareSemanticContext(runtime, request.spec)
    if (request.action === "prepare") return plan
    if (request.expectedPlanSha256 !== plan.planSha256) return yield* Effect.fail(refuse("Stale activation plan"))
    switch (request.action) {
      case "rule-review-graph": return (yield* withLocalActivationSession(request.durableRoot, runtime, rt => readRuleReviewGraph(rt, request.durableRoot, plan, request.review))).result
      case "history-graph": return yield* readRuleActivationRevision(runtime, request.durableRoot, plan, request.decision, request.relationUid, request.usageContent)
      case "initialize": return yield* prepareActivationInitialization(runtime, plan, request.config, request.target)
      case "execute-matched": return yield* executeMatchedActivations(runtime, plan, request.decision, request.mode, request.cell, NativeAdaptiveHttpClient)
      case "learn-matched": return yield* prepareMatchedActivationLearning(runtime, plan, request.feedback, request.target)
      case "learn": return yield* prepareActivationLearning(runtime, plan, request.feedback, request.target)
      case "select": return yield* selectContextActivation(runtime, plan, request.decision)
      case "assemble": return yield* assembleContextActivation(runtime, plan, request.decision)
      case "topology-propose": return yield* proposeContextRetirements(runtime, plan, request.basis, request.maximumCandidates)
      case "topology-change": return yield* prepareContextTopologyChange(runtime, plan, request.change)
      case "execute": return yield* executeContextActivation(runtime, plan, request.decision, request.cell, NativeAdaptiveHttpClient, request.presentation, request.verification)
    }
  }).pipe(Effect.provide(makeCanonicalAtomV2DurableRuntimeFileLayer(request.durableRoot, request.journalLineageId, schemaBytes)))
})
export const contextActivationStdinProcess = (source: string) => Effect.gen(function* () {
  const result = yield* contextActivationProcess(yield* decodeGeneralJsonBytes(new TextEncoder().encode(source)))
  yield* canonicalJson(result)
  return `${contextJson(result)}\n`
})
const help = `hswm-activation --help | < request.json
Contract hswm-context-activation-cli/v1. Common fields: action, durableRoot (existing absolute directory), journalLineageId, full native schema. All actions except history, history-uses and read-execution take spec.
history + policyKey -> exact admitted revision, predecessor, source keys, and recorded feedback, executed frames and contextual scores. Optional ruleKey reads the pinned source even if never activated. Follow predecessor to page backward.
read-execution + policyKey + traceContent (from the original execution receipt) -> stored event, rule frames, prediction and contextual scores, including uses with no policy update.
history-uses + policyKey [, after: digest] -> execution and assessment receipts. Page a stable store until nextAfter is null.
history-graph + expectedPlanSha256 + decision + relationUid [, usageContent] -> JSON-LD for the exact revision, probe and (optionally) an unchanged use.
rule-review-graph + expectedPlanSha256 + review -> read-only JSON-LD comparing a single optional rule with both crossover orders and both same-candidate repeats from one policy revision. See _research/contextual_rule_forgetting_v1/README.md.
prepare -> plan. Execution and proposal actions require its exact expectedPlanSha256.
initialize + config {encoderRevision,featureNames,alpha} + target -> initial policy proposal.
select / assemble + decision {policyKey,features:{encoderRevision,eventSha256,values},mode:EXPLORE|EXPLOIT} -> contextual selection / complete selected and mandatory frames.
For independent rule contexts, initialize with encoderRevision:"hswm-rule-context-id/v1", featureNames equal to the supported context IDs, and alpha. Use features:"CONTEXT_ID" and a JSON event containing contextId. Only that context's coordinate receives the outcome. Unknown IDs are refused.
Alternatively use features:"EVENT_FIELDS" to encode the event using the admitted policy featureNames (bias then named boolean or numeric fields in [-1,1]); learning rechecks that encoding.
execute + decision + cell {base_url,model,max_tokens} -> one explicit model call and stored trace.
Optional presentation: canonical_json (default) | execution_tail | finite_table_tail. Complete frames and the full presentation count against maximumContextBytes; exact presented prompt and observed wire are checked during learning. finite_table_tail compiles the complete allowed rows of explicit finite programs, independently of the event; unknown or oversized programs are refused.
learn + feedback {traceContent,reward,observed,source} + target -> outcome-bound successor proposal.
execute-matched + decision (EXPLORE), mode (complement|complement-reversed|repeat|repeat-other), cell -> two explicit prediction calls before any learning, with observed wire evidence. Exactly two candidates required.
learn-matched + feedback {mode,first,second,observation} + target -> one atomic policy proposal. first/second are distinct matched native trace descriptors in execution order. observation refers to application/vnd.hswm.matched-binary-observation-v1+json with contract hswm-matched-binary-observation/v1, planSha256, eventSha256, output ("0"|"1"), evaluator. Both actions receive the reward for matching that single caller-bound observation.
Optional execute verification: {contract:"hswm-finite-execution-guard/v1",rules:[{relationKey,inputs:[{variable,eventField}],outputVariable:string|null}]}.
Bind every selected/mandatory frame in order and every finite variable exactly once. Inputs read top-level event fields as scalar text; outputVariable reads prediction. Unknown/missing bindings refuse before HTTP.
Guarded v3 requests retain exact bindings, prompt/wire and verdict. Violations persist the original trace then exit 2 with its descriptor; no answer correction or retry. Learning rechecks the verdict; violations accept only explicit zero reward. SATISFIED is finite consistency, not independently verified task utility.
topology-propose + basis {policyKey,feedbackContent,partition:TRAIN,minimumObservations} + maximumCandidates (1..8) -> bounded whole-bundle finite retirement candidates.
topology-change + change {operation:RETIRE|RESTORE,afterSpec,policyKey,basis,priorTopologyKey,topologyTarget,activationTarget} -> atomic scope and reset-W proposal. RESTORE uses basis:null and exact predecessor scope.
topology-read + topologyKey -> stored scope and latest policy for spec.event; no expectedPlanSha256 needed.
target: {key:{schemaVersion,lineageId,atomUid,revisionId},owner,authorizationRef,scope,decidedAt}.
All admission uses the existing owner writer; this CLI never submits a proposal.
Requires schema-admitted semantic_context_policy with candidate-root and supersedes references.
LinUCB ridge=1, deterministic top-1 bundle; mandatory roles remain active. Scores are not probabilities.
Features are caller encoded and versioned; rewards are caller attributed, not authenticated ground truth.
No neural weight training or global deletion. Local retirement requires exact finite meaning and complete role coverage; free prose is UNKNOWN. No general intelligence claim.
Exit 0 success, 2 refusal, 3 defect. Guides: docs/operations/HSWM_LOCAL_ACTIVATION_2026-10-18.md and docs/operations/HSWM_SEMANTIC_W_LOOP_2026-10-19.md
`
if (import.meta.main) {
  if (process.argv.length === 3 && process.argv[2] === "--help") process.stdout.write(help)
  else if (process.argv.length !== 2) { process.stderr.write(help); process.exitCode = 2 }
  else process.exitCode = await runArgvProcessMain({ refusalPrefix: "HSWM_ACTIVATION_REFUSED", program: () => readNodeStdin(1048576).pipe(Effect.flatMap(contextActivationStdinProcess)), describeFailure: error => String(error) }, [])
}
