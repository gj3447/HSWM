/**
 * Deterministic execution and Boolean-algebra identity of stored HSWM relation rules.
 *
 * A stored rule whose text parses under the closed grammar below is a term of the free Boolean
 * algebra over its input names.  This module evaluates such a term on an input (so prediction
 * does not depend on an LLM re-reading the sentence), and decides whether two rules denote the
 * same Boolean function by comparing complete truth tables, which is a canonical normal form.
 *
 * Grammar (fail closed on anything else):
 *   expr   := term ( OR term )*            OR  := "OR" | "or"
 *   term   := factor ( AND factor )*       AND := "AND" | "and"
 *   factor := NOT factor | "(" expr ")" | atom
 *   atom   := name | name "is" ("true" | "false")
 * Accepted wrappers of a stored rule text:
 *   - a bare expression;
 *   - a sentence "<anything> when <expr>." (e.g. "The door opens exactly when pressed is true.");
 *   - an hswm-controller-program/v1 JSON object, resolved for one controller (rule or default).
 *
 * The measured motivation and limits are recorded in _research/hswm_weak_link_v1/README.md
 * (W1, W2).  Rules that do not parse must stay on their existing LLM path; this module never
 * guesses a reading.
 */
import { Either } from "effect"

export const BOOLEAN_RULE_DOMAIN_V1 = "hswm-boolean-rule/v1" as const
export const MAXIMUM_TRUTH_TABLE_VARIABLES = 16

export type BooleanRule =
  | { readonly _tag: "Var"; readonly name: string; readonly value: boolean }
  | { readonly _tag: "Not"; readonly operand: BooleanRule }
  | { readonly _tag: "And" | "Or"; readonly left: BooleanRule; readonly right: BooleanRule }

export interface BooleanRuleError {
  readonly code: "UNPARSED_RULE" | "UNKNOWN_CONTROLLER_PROGRAM" | "MISSING_INPUT" | "TOO_MANY_VARIABLES"
  readonly detail: string
}

const fail = (code: BooleanRuleError["code"], detail: string): Either.Either<never, BooleanRuleError> =>
  Either.left({ code, detail })

const TOKEN = /\s*(\(|\)|[A-Za-z_][A-Za-z0-9_]*)/y
const KEYWORDS: ReadonlySet<string> = new Set(["AND", "OR", "NOT", "and", "or", "not", "is", "true", "false"])

const tokenize = (text: string): Either.Either<readonly string[], BooleanRuleError> => {
  const tokens: string[] = []
  const pattern = new RegExp(TOKEN.source, "y")
  let index = 0
  while (index < text.length) {
    if (/^\s*$/.test(text.slice(index))) break
    pattern.lastIndex = index
    const match = pattern.exec(text)
    if (match === null) return fail("UNPARSED_RULE", `unexpected character at ${index} in ${JSON.stringify(text)}`)
    tokens.push(match[1] as string)
    index = pattern.lastIndex
  }
  return tokens.length === 0 ? fail("UNPARSED_RULE", "empty rule") : Either.right(tokens)
}

/** Parse a bare Boolean expression. */
export const parseBooleanExpression = (text: string): Either.Either<BooleanRule, BooleanRuleError> =>
  Either.flatMap(tokenize(text), tokens => {
    let position = 0
    const peek = (): string | undefined => tokens[position]
    const upper = (): string | undefined => peek()?.toUpperCase()
    const factor = (): Either.Either<BooleanRule, BooleanRuleError> => {
      const token = peek()
      if (token === undefined) return fail("UNPARSED_RULE", `expression ends early in ${JSON.stringify(text)}`)
      position += 1
      if (token.toUpperCase() === "NOT") return Either.map(factor(), operand => ({ _tag: "Not" as const, operand }))
      if (token === "(") {
        return Either.flatMap(expr(), inner => {
          if (peek() !== ")") return fail("UNPARSED_RULE", `unbalanced parenthesis in ${JSON.stringify(text)}`)
          position += 1
          return Either.right(inner)
        })
      }
      if (token === ")" || KEYWORDS.has(token)) return fail("UNPARSED_RULE", `unexpected ${JSON.stringify(token)} in ${JSON.stringify(text)}`)
      if (peek() === "is") {
        const literal = tokens[position + 1]
        if (literal !== "true" && literal !== "false") return fail("UNPARSED_RULE", `expected true/false after ${token} is`)
        position += 2
        return Either.right({ _tag: "Var", name: token, value: literal === "true" })
      }
      return Either.right({ _tag: "Var", name: token, value: true })
    }
    const chain = (tag: "And" | "Or", operand: () => Either.Either<BooleanRule, BooleanRuleError>) =>
      (): Either.Either<BooleanRule, BooleanRuleError> => {
        let result = operand()
        while (Either.isRight(result) && upper() === tag.toUpperCase()) {
          position += 1
          const left: BooleanRule = result.right
          result = Either.map(operand(), right => ({ _tag: tag, left, right }))
        }
        return result
      }
    const term = chain("And", factor)
    const expr = chain("Or", term)
    return Either.flatMap(expr(), rule =>
      position === tokens.length ? Either.right(rule) : fail("UNPARSED_RULE", `trailing ${JSON.stringify(peek())} in ${JSON.stringify(text)}`))
  })

/** Parse a stored rule text; `controller` selects the rule of an hswm-controller-program/v1 object. */
export const parseStoredRule = (text: string, controller?: string): Either.Either<BooleanRule, BooleanRuleError> => {
  const trimmed = text.trim()
  if (trimmed.startsWith("{")) {
    const program = Either.try({ try: () => JSON.parse(trimmed) as unknown, catch: () => ({ code: "UNPARSED_RULE" as const, detail: "invalid JSON rule" }) })
    return Either.flatMap(program, value => {
      if (typeof value !== "object" || value === null) return fail("UNKNOWN_CONTROLLER_PROGRAM", "not an object")
      const p = value as { schema?: unknown; default?: unknown; rules?: unknown }
      if (p.schema !== "hswm-controller-program/v1" || typeof p.default !== "string" || !Array.isArray(p.rules))
        return fail("UNKNOWN_CONTROLLER_PROGRAM", "expected hswm-controller-program/v1 with default and rules")
      const rules = p.rules as ReadonlyArray<{ controller?: unknown; expression?: unknown }>
      if (rules.some(r => typeof r.controller !== "string" || typeof r.expression !== "string"))
        return fail("UNKNOWN_CONTROLLER_PROGRAM", "rule entries need controller and expression strings")
      if (new Set(rules.map(r => r.controller)).size !== rules.length) return fail("UNKNOWN_CONTROLLER_PROGRAM", "duplicate controller rule")
      const chosen = rules.find(r => r.controller === controller)
      return parseBooleanExpression((chosen?.expression ?? p.default) as string)
    })
  }
  const sentence = /^.*?\bwhen\s+(.+?)\.?$/s.exec(trimmed)
  return parseBooleanExpression(sentence === null ? trimmed : (sentence[1] as string))
}

/** Input names of a rule, sorted. */
export const ruleVariables = (rule: BooleanRule): readonly string[] => {
  const names = new Set<string>()
  const visit = (node: BooleanRule): void => {
    if (node._tag === "Var") names.add(node.name)
    else if (node._tag === "Not") visit(node.operand)
    else { visit(node.left); visit(node.right) }
  }
  visit(rule)
  return [...names].sort()
}

const evaluateTotal = (rule: BooleanRule, input: Readonly<Record<string, boolean>>): boolean => {
  switch (rule._tag) {
    case "Var": return input[rule.name] === rule.value
    case "Not": return !evaluateTotal(rule.operand, input)
    case "And": return evaluateTotal(rule.left, input) && evaluateTotal(rule.right, input)
    case "Or": return evaluateTotal(rule.left, input) || evaluateTotal(rule.right, input)
  }
}

/** Evaluate a rule; every input name the rule mentions must be present as a boolean. */
export const evaluateBooleanRule = (rule: BooleanRule, input: Readonly<Record<string, unknown>>): Either.Either<boolean, BooleanRuleError> => {
  const missing = ruleVariables(rule).filter(name => typeof input[name] !== "boolean")
  return missing.length > 0
    ? fail("MISSING_INPUT", `missing boolean input ${missing.join(", ")}`)
    : Either.right(evaluateTotal(rule, input as Readonly<Record<string, boolean>>))
}

/** Complete truth table over `variables` (rows in binary order, first variable most significant). */
export const truthTable = (rule: BooleanRule, variables: readonly string[]): Either.Either<string, BooleanRuleError> => {
  if (variables.length > MAXIMUM_TRUTH_TABLE_VARIABLES)
    return fail("TOO_MANY_VARIABLES", `${variables.length} variables exceed ${MAXIMUM_TRUTH_TABLE_VARIABLES}`)
  const missing = ruleVariables(rule).filter(name => !variables.includes(name))
  if (missing.length > 0) return fail("MISSING_INPUT", `table variables omit ${missing.join(", ")}`)
  const rows: string[] = []
  for (let row = 0; row < 2 ** variables.length; row += 1) {
    const input = Object.fromEntries(variables.map((name, i) => [name, ((row >> (variables.length - 1 - i)) & 1) === 1]))
    rows.push(evaluateTotal(rule, input) ? "1" : "0")
  }
  return Either.right(rows.join(""))
}

/** Same element of the Boolean algebra: equal truth tables over the union of both rules' inputs. */
export const sameBooleanFunction = (a: BooleanRule, b: BooleanRule): Either.Either<boolean, BooleanRuleError> => {
  const variables = [...new Set([...ruleVariables(a), ...ruleVariables(b)])].sort()
  return Either.flatMap(truthTable(a, variables), left => Either.map(truthTable(b, variables), right => left === right))
}

/**
 * Semantic change between two stored rule texts.  Parsed rules compare by Boolean function;
 * if either text does not parse, the comparison falls back to string inequality and says so.
 */
export const semanticChange = (parent: string, candidate: string, controller?: string): {
  readonly changed: boolean
  readonly basis: "BOOLEAN_FUNCTION" | "STRING_FALLBACK"
} => {
  const compared = Either.flatMap(parseStoredRule(parent, controller), p =>
    Either.flatMap(parseStoredRule(candidate, controller), c => sameBooleanFunction(p, c)))
  return Either.isRight(compared)
    ? { changed: !compared.right, basis: "BOOLEAN_FUNCTION" }
    : { changed: parent !== candidate, basis: "STRING_FALLBACK" }
}
