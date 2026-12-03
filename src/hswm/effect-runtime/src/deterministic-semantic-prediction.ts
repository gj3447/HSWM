/**
 * Deterministic-first prediction for a stored HSWM semantic relation (weak-link remedy R1, step K3).
 *
 * The measured weak link (_research/hswm_weak_link_v1/README.md, W1) is that an LLM asked to apply a
 * stored rule to cases does not reliably execute it: on the same stored rules the deterministic
 * executor scored 49/64 against the LLM's 31/64. This router executes the rule in code whenever every
 * case's rule parses under the closed Boolean grammar of boolean-rule-domain.ts and every input it
 * mentions is present; otherwise it hands the unchanged request to the existing LLM path and records
 * why. It never guesses a reading and never edits the LLM runtime: the caller supplies the LLM call.
 *
 * Event shape (as produced by the continual harness's actorEvent):
 *   {"task": string?, "cases": [{"controller": string, <input>: boolean, ...}, ...]}
 * Prediction shape (as read by assessBits): one "1"/"0" per case, in case order.
 */
import { Effect, Either } from "effect"
import { evaluateBooleanRule, parseStoredRule, type BooleanRuleError } from "./boolean-rule-domain.js"

export const DETERMINISTIC_SEMANTIC_PREDICTION_V1 = "hswm-deterministic-semantic-prediction/v1" as const
export const DETERMINISTIC_UNCERTAINTY = "none: the stored rule was executed deterministically; the rule itself may still be wrong" as const

export interface DelegationReason {
  readonly code: BooleanRuleError["code"] | "EVENT_NOT_CASES"
  readonly detail: string
  readonly caseIndex: number | null
}

export type PredictionRoute =
  | { readonly _tag: "Deterministic"; readonly prediction: string; readonly uncertainty: typeof DETERMINISTIC_UNCERTAINTY }
  | { readonly _tag: "DelegateToLlm"; readonly reason: DelegationReason }

const delegate = (code: DelegationReason["code"], detail: string, caseIndex: number | null = null): PredictionRoute =>
  ({ _tag: "DelegateToLlm", reason: { code, detail, caseIndex } })

const casesOf = (event: string): ReadonlyArray<Readonly<Record<string, unknown>>> | null => {
  const parsed = Either.try({ try: () => JSON.parse(event) as unknown, catch: () => null })
  if (Either.isLeft(parsed)) return null
  const value = parsed.right
  if (typeof value !== "object" || value === null || !("cases" in value) || !Array.isArray(value.cases) || value.cases.length === 0) return null
  const cases = value.cases as readonly unknown[]
  return cases.every(c => typeof c === "object" && c !== null && typeof (c as Record<string, unknown>)["controller"] === "string")
    ? cases as ReadonlyArray<Readonly<Record<string, unknown>>>
    : null
}

/** Decide, without any model call, whether the stored rule can answer this event in code. */
export const routeSemanticPrediction = (semanticText: string, event: string): PredictionRoute => {
  const cases = casesOf(event)
  if (cases === null) return delegate("EVENT_NOT_CASES", "event is not a nonempty JSON case list with controller names")
  const bits: string[] = []
  for (const [index, input] of cases.entries()) {
    const controller = input["controller"] as string
    const value = Either.flatMap(parseStoredRule(semanticText, controller), rule => evaluateBooleanRule(rule, input))
    if (Either.isLeft(value)) return delegate(value.left.code, value.left.detail, index)
    bits.push(value.right ? "1" : "0")
  }
  return { _tag: "Deterministic", prediction: bits.join(""), uncertainty: DETERMINISTIC_UNCERTAINTY }
}

export interface RoutedPrediction {
  readonly contract: typeof DETERMINISTIC_SEMANTIC_PREDICTION_V1
  readonly source: "DETERMINISTIC_RULE" | "LLM"
  readonly prediction: string
  readonly uncertainty: string
  readonly delegation: DelegationReason | null
}

/** Run the stored rule in code when possible; otherwise run the supplied LLM prediction unchanged. */
export const predictDeterministicFirst = <E, R>(
  semanticText: string,
  event: string,
  llm: Effect.Effect<{ readonly prediction: string; readonly uncertainty: string }, E, R>
): Effect.Effect<RoutedPrediction, E, R> => {
  const route = routeSemanticPrediction(semanticText, event)
  return route._tag === "Deterministic"
    ? Effect.succeed({ contract: DETERMINISTIC_SEMANTIC_PREDICTION_V1, source: "DETERMINISTIC_RULE", prediction: route.prediction, uncertainty: route.uncertainty, delegation: null })
    : Effect.map(llm, output => ({ contract: DETERMINISTIC_SEMANTIC_PREDICTION_V1, source: "LLM" as const, prediction: output.prediction, uncertainty: output.uncertainty, delegation: route.reason }))
}
