#!/usr/bin/env node
/** One-request activation CLI. Proposals never grant canonical write authority. */
import { Effect, Either, Schema } from "effect"
import { canonicalJson } from "./adaptive-domain.js"
import { NativeAdaptiveHttpClient } from "./adaptive-executor.js"
import { canonicalJsonBytes, decodeCanonicalJsonBytes } from "./canonical-atom-v2-json.js"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "./canonical-atom-v2-durable-runtime.js"
import { runArgvProcessMain, readNodeStdin, refuse } from "./effect-process-main.js"
import { decodeGeneralJsonBytes } from "./general-json-domain.js"
import { PosixFileSystem } from "./effect-posix-filesystem.js"
import { ContextSpecSchema, contextJson } from "./semantic-context-domain.js"
import { prepareSemanticContext } from "./semantic-context-runtime.js"
import { ActivationConfigSchema } from "./semantic-context-activation-domain.js"
import { ContextPresentationSchema } from "./semantic-context-presentation-domain.js"
import { FiniteExecutionGuardSchema } from "./semantic-context-finite-execution-domain.js"
import { CanonicalAtomV2KeySchema } from "./canonical-atom-v2-schema.js"
import { GuardSynthesisSchema, TopologyChangeSchema, proposeContextRetirements, prepareContextGuardSynthesis,
  prepareContextTopologyChange, readContextTopology } from "./semantic-context-topology-runtime.js"
import { prepareContextTopologyRetry, reprepareContextTopologyChange, TopologyRetrySchema } from "./semantic-context-topology-retry.js"
import { ActivationDecisionSchema, ActivationFeedbackSchema, PairedActivationTrainingSchema, CoalitionActivationTrainingSchema,
  prepareActivationInitialization, prepareActivationLearning, preparePairedActivationLearning, prepareCoalitionActivationLearning, prepareActivationSourceRefresh,
  selectContextActivation, assembleContextActivation, executeContextActivation } from "./semantic-context-activation-runtime.js"

const store = { contract: Schema.Literal("hswm-context-activation-cli/v1"), durableRoot: Schema.String.pipe(Schema.pattern(/^\//)),
  journalLineageId: Schema.NonEmptyString, schema: Schema.Unknown }
const base = { ...store, spec: ContextSpecSchema }
const digest = Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/))
const pinned = { ...base, expectedPlanSha256: digest }
const Request = Schema.Union(
  Schema.Struct({ ...base, action: Schema.Literal("prepare") }),
  Schema.Struct({ ...pinned, action: Schema.Literal("initialize"), config: ActivationConfigSchema, target: Schema.Unknown }),
  Schema.Struct({ ...pinned, action: Schema.Literal("refresh-sources"), priorPolicyKey: CanonicalAtomV2KeySchema, target: Schema.Unknown }),
  Schema.Struct({ ...pinned, action: Schema.Literal("learn"), feedback: ActivationFeedbackSchema, target: Schema.Unknown }),
  Schema.Struct({ ...pinned, action: Schema.Literal("learn-paired-credit"), training: PairedActivationTrainingSchema, target: Schema.Unknown }),
  Schema.Struct({ ...pinned, action: Schema.Literal("learn-coalition-outcomes"), training: CoalitionActivationTrainingSchema, target: Schema.Unknown }),
  Schema.Struct({ ...pinned, action: Schema.Literal("select", "assemble"), decision: ActivationDecisionSchema }),
  Schema.Struct({ ...pinned, action: Schema.Literal("topology-propose"), basis: Schema.Unknown, maximumCandidates: Schema.Number }),
  Schema.Struct({ ...pinned, action: Schema.Literal("topology-synthesize-guard"), synthesis: GuardSynthesisSchema }),
  Schema.Struct({ ...pinned, action: Schema.Literal("topology-change", "topology-prepare-retry"), change: TopologyChangeSchema }),
  Schema.Struct({ ...store, action: Schema.Literal("topology-reprepare"), retry: TopologyRetrySchema, retrySha256: digest }),
  Schema.Struct({ ...base, action: Schema.Literal("topology-read"), topologyKey: CanonicalAtomV2KeySchema }),
  Schema.Struct({ ...pinned, action: Schema.Literal("execute"), decision: ActivationDecisionSchema, cell: Schema.Unknown, presentation: Schema.optional(ContextPresentationSchema), verification: Schema.optional(FiniteExecutionGuardSchema) })
)
export const contextActivationProcess = (raw: unknown) => Effect.gen(function* () {
  const request = yield* Schema.decodeUnknownEither(Request)(raw, { onExcessProperty: "error" }).pipe(Either.mapLeft(() => refuse("Invalid activation request; see --help")))
  const fs = yield* PosixFileSystem
  if ((yield* fs.identity(request.durableRoot, "activation-existing-store")).kind !== "DIRECTORY") return yield* Effect.fail(refuse("durableRoot must exist"))
  const schemaBytes = yield* canonicalJsonBytes(yield* decodeCanonicalJsonBytes(new TextEncoder().encode(contextJson(request.schema))))
  return yield* Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    if (request.action === "topology-reprepare") return yield* reprepareContextTopologyChange(runtime, request.retry, request.retrySha256)
    if (request.action === "topology-read") return yield* readContextTopology(runtime, request.topologyKey, request.spec.event)
    const plan = yield* prepareSemanticContext(runtime, request.spec)
    if (request.action === "prepare") return plan
    if (request.expectedPlanSha256 !== plan.planSha256) return yield* Effect.fail(refuse("Stale activation plan"))
    switch (request.action) {
      case "initialize": return yield* prepareActivationInitialization(runtime, plan, request.config, request.target)
      case "refresh-sources": return yield* prepareActivationSourceRefresh(runtime, plan, request.priorPolicyKey, request.target)
      case "learn": return yield* prepareActivationLearning(runtime, plan, request.feedback, request.target)
      case "learn-paired-credit": return yield* preparePairedActivationLearning(runtime, plan, request.training, request.target)
      case "learn-coalition-outcomes": return yield* prepareCoalitionActivationLearning(runtime, plan, request.training, request.target)
      case "select": return yield* selectContextActivation(runtime, plan, request.decision)
      case "assemble": return yield* assembleContextActivation(runtime, plan, request.decision)
      case "topology-propose": return yield* proposeContextRetirements(runtime, plan, request.basis, request.maximumCandidates)
      case "topology-synthesize-guard": return yield* prepareContextGuardSynthesis(runtime, plan, request.synthesis)
      case "topology-change": return yield* prepareContextTopologyChange(runtime, plan, request.change)
      case "topology-prepare-retry": return yield* prepareContextTopologyRetry(runtime, plan, request.change)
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
Contract hswm-context-activation-cli/v1. Common fields: action, durableRoot (existing absolute directory), journalLineageId, full native schema, spec.
prepare -> plan. Other actions require its exact expectedPlanSha256.
initialize + config {encoderRevision,featureNames,alpha} + target -> initial policy proposal.
refresh-sources + priorPolicyKey + target -> same policy lineage, reset statistics, exact old and new role source revisions.
The current relations must retain their semantic content and ordered roles and explicitly reference newer revisions in those source lineages.
select / assemble + decision {policyKey,features:{encoderRevision,eventSha256,values},mode:EXPLORE|EXPLOIT} -> contextual selection / complete selected and mandatory frames.
execute + decision + cell {base_url,model,max_tokens} -> one explicit model call and stored trace.
Optional presentation: canonical_json (default) | execution_tail | finite_table_tail | finite_table_compact | pooled_context_v1 | source_evidence_tail. Complete frames and the full presentation count against maximumContextBytes; exact presented prompt and observed wire are checked during learning.
pooled_context_v1 shares the exact event and participants across frames while keeping ordered roles.
Both finite presentations compile complete allowed rows independently of the event. finite_table_compact shares exact participants across frames and keeps ordered role occurrences. Unknown or oversized finite programs are refused.
learn + feedback {traceContent,reward,observed,source} + target -> outcome-bound successor proposal.
learn-paired-credit + training {contract:"hswm-paired-activation-training/v1",policyKey,partition:TRAIN,cases} + target -> paired-credit successor proposal.
Each case binds event, observation {contract:"hswm-finite-output-observation/v1",eventSha256,output,receipt}, and traces {base,a,b,both}.
The receipt binds JSON {contract:"hswm-finite-output-measurement/v1",eventSha256,output}. Use compact guarded traces, two one-rule candidates and a fresh policy with shared mandatory roots.
Feature names start with bias. Additional names are exact top-level boolean or finite [-1,1] numeric fields bound by the verified rule inputs. Paired selection checks those same values.
The paired score maps contribution from [-1,1] to [0,1]; ordinary outcome feedback is a different objective.
learn-coalition-outcomes + training {contract:"hswm-coalition-activation-training/v1",policyKey,partition:TRAIN,cases} + target -> measured joint-outcome successor.
Use all three ordered two-rule candidates over the same mandatory roots; a,b,c denote the three added root UIDs in ascending order.
Each case uses the same typed observation as paired credit and guarded traces {base,a,b,c,ab,ac,bc,abc}. The update uses the observed success of each eligible pair.
Optional execute verification: {contract:"hswm-finite-execution-guard/v1",rules:[{relationKey,inputs:[{variable,eventField}],outputVariable:string|null}]}.
Bind every selected/mandatory frame in order and every finite variable exactly once. Inputs read top-level event fields as scalar text; outputVariable reads prediction. Unknown/missing bindings refuse before HTTP.
Guarded v3 requests retain exact bindings, prompt/wire and verdict. Violations persist the original trace then exit 2 with its descriptor; no answer correction or retry. Learning rechecks the verdict; violations accept only explicit zero reward. SATISFIED is finite consistency, not independently verified task utility.
topology-propose + basis {policyKey,feedbackContent,partition:TRAIN,minimumObservations} + maximumCandidates (1..8) -> bounded whole-bundle finite retirement candidates.
topology-synthesize-guard + synthesis {basis,referenceKey,target} -> finite guard relation proposal and prospective afterSpec.
Use an executed finite reference key with input and output bindings. The recorded zero-reward feedback observed field must encode
{contract:"hswm-finite-output-observation/v1",eventSha256,output,receipt}. Receipt is a content descriptor for the existing observed evidence.
Pass the admitted guard to topology-change REFINE. A generated condition still needs held-out evaluation.
topology-change + change {operation:RETIRE|REFINE|RESTORE|RECOVER|REFRESH_SOURCES,afterSpec,policyKey,basis,priorTopologyKey,topologyTarget,activationTarget} -> atomic scope and reset-W proposal.
REFINE appends one admitted finite guard derived from the exact zero-reward execution. RESTORE uses basis:null and the exact predecessor scope.
RECOVER uses basis:null and the exact predecessor scope when a REFINE guard has a newer revision. The retained source revisions must still match.
REFRESH_SOURCES uses basis:null and the same admitted layout. It advances the topology and its matching W together when the relations adopt newer exact sources.
topology-prepare-retry + change -> same proposal with its original journal and scope witness.
topology-reprepare + retry + retrySha256 -> fresh proposal after disjoint journal commits. Use the original witness SHA. Omit spec and expectedPlanSha256.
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
