/**
 * Code-owned composition of controller-scoped rules (weak-link remedy R8).
 *
 * Measured cause (_research/hswm_weak_link_v1/README.md, C7, EV16): the rule-search tool found the
 * unique train-consistent rule for the new controller, but the LLM wrote it back as one global sentence,
 * overwriting (or blending with) the rule already learned for another controller; the gate then held the
 * candidate. Replaying the recorded rounds with composition done in code turned round 2 into an accept and
 * the audit from 49/64 into 64/64.
 *
 * This module writes the candidate into an hswm-controller-program/v1 object, changing only the entry
 * of the named controller. A stored sentence or bare expression becomes the program's default, so every
 * other controller keeps its function exactly (checked by truth table before returning).
 */
import { Either } from "effect"
import { parseBooleanExpression, parseStoredRule, sameBooleanFunction, type BooleanRuleError } from "./boolean-rule-domain.js"

export const CONTROLLER_PROGRAM_SCHEMA = "hswm-controller-program/v1" as const

export interface ControllerProgram {
  readonly schema: typeof CONTROLLER_PROGRAM_SCHEMA
  readonly default: string
  readonly rules: ReadonlyArray<{ readonly controller: string; readonly expression: string }>
}

const failure = (detail: string): BooleanRuleError => ({ code: "UNPARSED_RULE", detail })

/** The stored text as a program: a program as is, otherwise the sentence's expression as the default. */
export const asControllerProgram = (stored: string): Either.Either<ControllerProgram, BooleanRuleError> => {
  const trimmed = stored.trim()
  if (trimmed.startsWith("{"))
    return Either.flatMap(parseStoredRule(trimmed, "\u0000"), () => {
      const p = JSON.parse(trimmed) as ControllerProgram
      return Either.right({ schema: CONTROLLER_PROGRAM_SCHEMA, default: p.default, rules: p.rules.map(r => ({ controller: r.controller, expression: r.expression })) })
    })
  const sentence = /^.*?\bwhen\s+(.+?)\.?$/s.exec(trimmed)
  const expression = sentence === null ? trimmed : (sentence[1] as string)
  return Either.map(parseBooleanExpression(expression), () => ({ schema: CONTROLLER_PROGRAM_SCHEMA, default: expression, rules: [] }))
}

/** Canonical text: rules sorted by controller, fixed key order. */
export const renderControllerProgram = (program: ControllerProgram): string =>
  JSON.stringify({ schema: program.schema, default: program.default,
    rules: [...program.rules].sort((a, b) => a.controller < b.controller ? -1 : a.controller > b.controller ? 1 : 0).map(r => ({ controller: r.controller, expression: r.expression })) })

/**
 * Replace (or add) the rule of one controller. Every controller in `preserve` must keep exactly the same
 * Boolean function as in the stored rule; otherwise the composition is refused.
 */
export const composeControllerRule = (
  stored: string,
  controller: string,
  expression: string,
  preserve: readonly string[]
): Either.Either<string, BooleanRuleError> =>
  Either.gen(function* () {
    yield* parseBooleanExpression(expression)
    const program = yield* asControllerProgram(stored)
    const next = renderControllerProgram({ ...program, rules: [...program.rules.filter(r => r.controller !== controller), { controller, expression }] })
    for (const other of preserve.filter(c => c !== controller)) {
      const same = yield* sameBooleanFunction(yield* parseStoredRule(stored, other), yield* parseStoredRule(next, other))
      if (!same) return yield* Either.left(failure(`composition changed the rule of ${other}`))
    }
    const written = yield* sameBooleanFunction(yield* parseStoredRule(next, controller), yield* parseBooleanExpression(expression))
    return written ? next : yield* Either.left(failure(`composition did not write the rule of ${controller}`))
  })
