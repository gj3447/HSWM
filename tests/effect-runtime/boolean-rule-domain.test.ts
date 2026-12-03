import { Either } from "effect"
import { expect, it } from "vitest"
import {
  evaluateBooleanRule, parseBooleanExpression, parseStoredRule, ruleVariables, sameBooleanFunction, semanticChange, truthTable,
  type BooleanRule
} from "../../src/hswm/effect-runtime/src/boolean-rule-domain.js"

const rule = (text: string, controller?: string): BooleanRule => Either.getOrThrow(parseStoredRule(text, controller))
const C15 = "The door opens when manualRelease is true or (power is true and locked is false)."
const C15_COMMUTED = "The door opens when (power is true and locked is false) or manualRelease is true."
const SEED29_CANDIDATE = "The door opens when (power is true and pressed is true) or (manualRelease is true)."
const PROGRAM = JSON.stringify({ schema: "hswm-controller-program/v1", default: "pressed",
  rules: [{ controller: "controller-E18", expression: "(power AND (manualRelease OR NOT pressed))" }] })

it("parses the recorded sentence and program formats into the same grammar", () => {
  expect(ruleVariables(rule(C15))).toEqual(["locked", "manualRelease", "power"])
  expect(ruleVariables(rule("The door opens exactly when pressed is true."))).toEqual(["pressed"])
  expect(ruleVariables(rule(PROGRAM, "controller-E18"))).toEqual(["manualRelease", "power", "pressed"])
  expect(ruleVariables(rule(PROGRAM, "controller-F18"))).toEqual(["pressed"])  // default applies
})

it("evaluates deterministically and refuses missing inputs", () => {
  const r = rule(C15)
  expect(Either.getOrThrow(evaluateBooleanRule(r, { power: true, locked: false, manualRelease: false }))).toBe(true)
  expect(Either.getOrThrow(evaluateBooleanRule(r, { power: true, locked: true, manualRelease: false }))).toBe(false)
  expect(Either.getLeft(evaluateBooleanRule(r, { power: true })).pipe(o => o._tag === "Some" ? o.value.code : null)).toBe("MISSING_INPUT")
})

it("treats a commuted rule as the same Boolean function and a different rule as different", () => {
  expect(Either.getOrThrow(sameBooleanFunction(rule(C15), rule(C15_COMMUTED)))).toBe(true)
  expect(Either.getOrThrow(sameBooleanFunction(rule(C15), rule(SEED29_CANDIDATE)))).toBe(false)
  expect(semanticChange(C15, C15_COMMUTED)).toEqual({ changed: false, basis: "BOOLEAN_FUNCTION" })
  expect(semanticChange(C15, SEED29_CANDIDATE)).toEqual({ changed: true, basis: "BOOLEAN_FUNCTION" })
})

it("uses algebraic laws, not syntax: De Morgan, double negation and absorption", () => {
  const same = (a: string, b: string) => Either.getOrThrow(sameBooleanFunction(Either.getOrThrow(parseBooleanExpression(a)), Either.getOrThrow(parseBooleanExpression(b))))
  expect(same("NOT (a AND b)", "NOT a OR NOT b")).toBe(true)
  expect(same("NOT NOT a", "a")).toBe(true)
  expect(same("a OR (a AND b)", "a")).toBe(true)
  expect(same("a AND b OR c", "(a AND b) OR c")).toBe(true)   // AND binds tighter than OR
  expect(same("a AND (b OR c)", "(a AND b) OR c")).toBe(false)
})

it("compares program rules per controller", () => {
  const added = JSON.stringify({ schema: "hswm-controller-program/v1", default: "pressed", rules: [
    { controller: "controller-E18", expression: "(power AND (manualRelease OR NOT pressed))" },
    { controller: "controller-F18", expression: "(NOT blueLamp OR (locked AND NOT inspectionTag))" }] })
  expect(semanticChange(PROGRAM, added, "controller-E18")).toEqual({ changed: false, basis: "BOOLEAN_FUNCTION" })
  expect(semanticChange(PROGRAM, added, "controller-F18")).toEqual({ changed: true, basis: "BOOLEAN_FUNCTION" })
})

it("fails closed on text outside the grammar and falls back to string comparison", () => {
  for (const text of ["", "power AND", "(power", "power xor locked", "power is maybe", "power AND AND locked", "power; drop"]) {
    expect(Either.isLeft(parseBooleanExpression(text))).toBe(true)
  }
  expect(Either.isLeft(parseStoredRule(JSON.stringify({ schema: "other", default: "x", rules: [] })))).toBe(true)
  expect(semanticChange("The door opens if it feels like it", "The door opens if it feels like it.")).toEqual({ changed: true, basis: "STRING_FALLBACK" })
})

it("bounds truth tables", () => {
  const wide = Either.getOrThrow(parseBooleanExpression(Array.from({ length: 17 }, (_, i) => `v${i}`).join(" OR ")))
  expect(Either.isLeft(truthTable(wide, ruleVariables(wide)))).toBe(true)
  expect(Either.getOrThrow(truthTable(Either.getOrThrow(parseBooleanExpression("a AND NOT b")), ["a", "b"]))).toBe("0010")
})
