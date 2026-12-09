import { expect, it } from "vitest"
import { observeChoices } from "../../src/hswm/effect-runtime/src/bhgman-program.js"

const basis = {
  schema: "hswm-native-reward-intervention/v1", mode: "FIXED_ACTION_SEQUENCE_IN_MEMORY",
  fresh_model_calls: 0, canonical_writes: 0, archive_sha256: "a".repeat(64), changed_choices: 0,
  choices: [
    { case: "a", plan_sha256: "b".repeat(64), trace_sha256: "c".repeat(64),
      observed: "show", masked: "show", rescued: "show", archived_choice: "show" },
    { case: "b", plan_sha256: "d".repeat(64), trace_sha256: "e".repeat(64),
      observed: "validate", masked: "show", rescued: "validate", archived_choice: "validate" },
  ],
}

it("measures the current receipt and binds it to the archived plans, independently of the Son thresholds", () => {
  const current = structuredClone(basis)
  for (const row of current.choices) if (row.case === "a") row.rescued = "bindings"
  current.changed_choices = 97
  expect(observeChoices(current, basis, basis.archive_sha256)).toEqual({ cases: 2, changed: 1, restored: 1 })
})

it("rejects missing, duplicated and cross-plan observations and non-local effects", () => {
  for (const mutate of [
    (r: typeof basis) => r.choices.pop(),
    (r: typeof basis) => { for (const row of r.choices) row.case = "a" },
    (r: typeof basis) => { for (const row of r.choices) row.plan_sha256 = "0".repeat(64) },
    (r: typeof basis) => { r.archive_sha256 = "0".repeat(64) },
    (r: typeof basis) => { r.canonical_writes = 1 },
  ]) {
    const invalid = structuredClone(basis)
    mutate(invalid)
    expect(() => observeChoices(invalid, basis, basis.archive_sha256)).toThrow()
  }
})
