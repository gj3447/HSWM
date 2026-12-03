import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { predictDeterministicFirst, routeSemanticPrediction } from "../../src/hswm/effect-runtime/src/deterministic-semantic-prediction.js"

const event = (cases: ReadonlyArray<Record<string, unknown>>) => JSON.stringify({ task: "Predict each door controller using the stored semantic relation.", cases })
const door = (controller: string, power: boolean, locked: boolean, pressed: boolean) =>
  ({ controller, power, locked, pressed, manualRelease: false, blueLamp: false, inspectionTag: false })

describe("deterministic-first semantic prediction", () => {
  it("executes a stored sentence rule in case order", () => {
    const rule = "The door opens exactly when power is true and locked is false and pressed is true."
    const route = routeSemanticPrediction(rule, event([door("A", true, false, true), door("A", true, true, true), door("A", false, false, true)]))
    expect(route).toMatchObject({ _tag: "Deterministic", prediction: "100" })
  })

  it("resolves a controller program per case", () => {
    const program = JSON.stringify({ schema: "hswm-controller-program/v1", default: "pressed", rules: [{ controller: "B", expression: "power AND NOT locked" }] })
    const route = routeSemanticPrediction(program, event([door("A", false, true, true), door("B", true, false, false), door("B", true, true, true)]))
    expect(route).toMatchObject({ _tag: "Deterministic", prediction: "110" })
  })

  it("delegates with the reason instead of guessing", () => {
    expect(routeSemanticPrediction("The door opens when the lamp looks blue-ish.", event([door("A", true, false, true)])))
      .toMatchObject({ _tag: "DelegateToLlm", reason: { code: "UNPARSED_RULE", caseIndex: 0 } })
    expect(routeSemanticPrediction("power AND tripped", event([door("A", true, false, true)])))
      .toMatchObject({ _tag: "DelegateToLlm", reason: { code: "MISSING_INPUT", caseIndex: 0 } })
    expect(routeSemanticPrediction("power", "free text event")).toMatchObject({ _tag: "DelegateToLlm", reason: { code: "EVENT_NOT_CASES" } })
    expect(routeSemanticPrediction("power", event([{ power: true }]))).toMatchObject({ _tag: "DelegateToLlm", reason: { code: "EVENT_NOT_CASES" } })
  })

  it("calls the LLM only when it delegates", async () => {
    let calls = 0
    const llm = Effect.sync(() => { calls += 1; return { prediction: "1", uncertainty: "model" } })
    const coded = await Effect.runPromise(predictDeterministicFirst("power", event([door("A", true, false, false)]), llm))
    expect(coded).toMatchObject({ source: "DETERMINISTIC_RULE", prediction: "1", delegation: null })
    expect(calls).toBe(0)
    const delegated = await Effect.runPromise(predictDeterministicFirst("The door opens when it feels right.", event([door("A", true, false, false)]), llm))
    expect(delegated).toMatchObject({ source: "LLM", prediction: "1", uncertainty: "model", delegation: { code: "UNPARSED_RULE" } })
    expect(calls).toBe(1)
  })

  // Rules and cases recorded by the 2026-10-15 assisted continual-learning study (local, read only).
  const study = resolve(import.meta.dirname, "../../../HSWM_LIKENESS/.local/continuous-learning-2026-10-15/assisted-experiment")
  it.skipIf(!existsSync(study))("executes a rule learned in the recorded assisted study on its gate cases", () => {
    const protocol = JSON.parse(readFileSync(resolve(study, "protocol.json"), "utf8"))
    const rule = JSON.parse(readFileSync(resolve(study, "seed-17/round-1.json"), "utf8")).candidate.semantic.semanticText as string
    const cases = protocol.cases.filter((c: { split: string }) => c.split === "gate")
    const route = routeSemanticPrediction(rule, event(cases.map((c: { task: string; input: Record<string, boolean> }) => ({ controller: c.task, ...c.input }))))
    expect(route._tag).toBe("Deterministic")
  })
})
