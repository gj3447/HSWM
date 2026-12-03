import { Either } from "effect"
import { describe, expect, it } from "vitest"
import { asControllerProgram, composeControllerRule } from "../../src/hswm/effect-runtime/src/controller-rule-composition.js"
import { evaluateBooleanRule, parseStoredRule } from "../../src/hswm/effect-runtime/src/boolean-rule-domain.js"

const C = "controller-C15", D = "controller-D15"
const run = (text: string, controller: string, input: Record<string, boolean>) =>
  Either.getOrThrow(Either.flatMap(parseStoredRule(text, controller), rule => evaluateBooleanRule(rule, input)))
const all = { power: true, locked: true, pressed: true, manualRelease: false, blueLamp: false, inspectionTag: false }

describe("controller rule composition", () => {
  it("turns the recorded round-1 sentence into a program and keeps it as the default", () => {
    const stored = "The door opens exactly when pressed is true."
    const once = Either.getOrThrow(composeControllerRule(stored, C, "(manualRelease OR (NOT locked AND power))", [C, D]))
    expect(JSON.parse(once)).toEqual({ schema: "hswm-controller-program/v1", default: "pressed is true",
      rules: [{ controller: C, expression: "(manualRelease OR (NOT locked AND power))" }] })
    expect(run(once, D, all)).toBe(true)
    expect(run(once, C, all)).toBe(false)
  })

  it("adds the second controller without changing the first (the recorded round-2 failure)", () => {
    const stored = Either.getOrThrow(composeControllerRule("The door opens exactly when pressed is true.", C, "(manualRelease OR (NOT locked AND power))", [C, D]))
    const twice = Either.getOrThrow(composeControllerRule(stored, D, "(pressed AND (blueLamp OR power))", [C, D]))
    expect(JSON.parse(twice).rules.map((r: { controller: string }) => r.controller)).toEqual([C, D])
    expect(run(twice, C, all)).toBe(false)
    expect(run(twice, D, all)).toBe(true)
  })

  it("is canonical and idempotent", () => {
    const stored = "pressed"
    const a = Either.getOrThrow(composeControllerRule(stored, D, "power", [C, D]))
    const b = Either.getOrThrow(composeControllerRule(Either.getOrThrow(composeControllerRule(stored, C, "locked", [C, D])), D, "power", [C, D]))
    expect(Either.getOrThrow(composeControllerRule(a, D, "power", [C, D]))).toBe(a)
    expect(JSON.parse(b).rules.map((r: { controller: string }) => r.controller)).toEqual([C, D])
  })

  it("refuses an unparsed candidate or stored rule instead of guessing", () => {
    expect(Either.isLeft(composeControllerRule("pressed", C, "power AND", [C]))).toBe(true)
    expect(Either.isLeft(composeControllerRule("The door opens when it feels right.", C, "power", [C]))).toBe(true)
    expect(Either.isLeft(asControllerProgram("{\"schema\":\"other\"}"))).toBe(true)
  })
})
