/** Read-only subprocess used to check map selection after reopening a fixture. */
import { readFileSync } from "node:fs"
import { Effect } from "effect"
import { assembleSchurActivation } from "../../_research/cross_layer_map_v1/schur-activation-map.mjs"
import { canonicalAtomV2SchemaContentBytes } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-content-bound.js"
import {
  CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer
} from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-runtime.js"
import type { HSWMCanonicalSchemaV2 } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-schema.js"
import { NodePosixServicesLive } from "../../src/hswm/effect-runtime/src/effect-posix-services.js"
import type { ContextSpec } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/src/semantic-context-runtime.js"

const input = JSON.parse(readFileSync(0, "utf8")) as {
  durableRoot: string
  journalLineageId: string
  schema: HSWMCanonicalSchemaV2
  spec: ContextSpec
  expectedPlanSha256: string
  decision: unknown
}
const result = await Effect.runPromise(Effect.gen(function* () {
  const bytes = yield* canonicalAtomV2SchemaContentBytes(input.schema)
  const readOnly = makeCanonicalAtomV2DurableRuntimeReadOnlyFileLayer(input.durableRoot, input.journalLineageId, bytes)
  return yield* Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    const plan = yield* prepareSemanticContext(runtime, input.spec)
    if (plan.planSha256 !== input.expectedPlanSha256) return yield* Effect.fail(new Error("Reopened plan differs"))
    return yield* assembleSchurActivation(runtime, plan, input.decision)
  }).pipe(Effect.provide(readOnly))
}).pipe(Effect.provide(NodePosixServicesLive)))
process.stdout.write(JSON.stringify(result) + "\n")
