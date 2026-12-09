/** Compile Son-owned criteria; the Spirit monitor emits measurements independently of them. */
import { Schema } from "effect"

const hash = Schema.String.pipe(Schema.pattern(/^[0-9a-f]{64}$/))
const choice = Schema.Literal("show", "validate", "bindings")
const Choice = Schema.Struct({
  case: Schema.NonEmptyString, plan_sha256: hash, trace_sha256: hash,
  observed: choice, masked: choice, rescued: choice, archived_choice: choice,
})
const Receipt = Schema.Struct({
  schema: Schema.Literal("hswm-native-reward-intervention/v1"),
  mode: Schema.Literal("FIXED_ACTION_SEQUENCE_IN_MEMORY"), archive_sha256: hash,
  fresh_model_calls: Schema.Literal(0), canonical_writes: Schema.Literal(0), choices: Schema.Array(Choice),
})
const term = <A extends string>(s: Schema.Schema<A>) => Schema.Struct({ kind: Schema.Literal("literal"), value: s })
const text = term(Schema.NonEmptyString)
const RuleRow = Schema.Struct({
  program: text, scope: term(Schema.Literal("NATIVE_W_FIXED_ACTION_REPLAY")),
  archive: term(hash), reference: term(hash), executor: term(Schema.Literal("bhgman:trinity:father")),
  judge: term(Schema.Literal("bhgman:trinity:son")), observer: term(Schema.Literal("bhgman:trinity:spirit")),
  controller: term(Schema.Literal("hswm.native-reward-replay/v1")),
  monitor: term(Schema.Literal("hswm.native-choice-monitor/v1")),
  receipt: term(Schema.Literal("hswm-native-reward-intervention/v1")),
  metric: text, comparison: text, threshold: Schema.Struct({ kind: Schema.Literal("literal"),
    value: Schema.String.pipe(Schema.pattern(/^(0|[1-9][0-9]{0,6})$/)),
    datatype: Schema.Literal("http://www.w3.org/2001/XMLSchema#integer") }),
})
const Query = Schema.Struct({ bundleSha256: hash, result: Schema.Array(RuleRow) })
type Metric = "cases" | "changed" | "restored"
type Comparison = "GE" | "EQ" | "LE"
type Requirement = { metric: Metric; comparison: Comparison; threshold: number }

export function compileProgram(reply: unknown, name: string) {
  const { bundleSha256, result } = Schema.decodeUnknownSync(Query)(reply)
  const rows = result.filter(row => row.program.value === name)
  const first = rows[0]
  if (!first) throw Error("program missing")
  const rules: Requirement[] = []
  for (const row of rows) {
    const metric = row.metric.value, comparison = row.comparison.value
    if ((metric !== "cases" && metric !== "changed" && metric !== "restored") ||
        (comparison !== "GE" && comparison !== "EQ" && comparison !== "LE") ||
        row.archive.value !== first.archive.value || row.reference.value !== first.reference.value ||
        rules.some(r => r.metric === metric)) throw Error("unbound or ambiguous program rule")
    rules.push({ metric, comparison, threshold: Number(row.threshold.value) })
  }
  return { name, revision: bundleSha256, scope: first.scope.value, archive: first.archive.value,
    reference: first.reference.value, executor: first.executor.value, judge: first.judge.value,
    observer: first.observer.value, controller: first.controller.value, monitor: first.monitor.value, rules }
}

export function observeChoices(value: unknown, basis: unknown, archive: string) {
  const data = Schema.decodeUnknownSync(Receipt)(value)
  const reference = Schema.decodeUnknownSync(Receipt)(basis)
  const expected = new Map(reference.choices.map(row => [row.case, row]))
  if (data.archive_sha256 !== archive || reference.archive_sha256 !== archive || !expected.size ||
      reference.choices.length !== expected.size || data.choices.length !== expected.size) {
    throw Error("archive or observation cohort mismatch")
  }
  const seen = new Set<string>()
  let changed = 0, restored = 0
  for (const row of data.choices) {
    const ref = expected.get(row.case)
    if (!ref || seen.has(row.case) || ref.plan_sha256 !== row.plan_sha256 ||
        ref.trace_sha256 !== row.trace_sha256 || ref.archived_choice !== row.archived_choice) {
      throw Error("missing, duplicated, or unbound observation")
    }
    seen.add(row.case)
    if (row.observed !== row.masked) changed++
    if (row.rescued === row.observed && row.observed === row.archived_choice) restored++
  }
  return { cases: seen.size, changed, restored }
}

export function judge(program: ReturnType<typeof compileProgram>, observation: ReturnType<typeof observeChoices>) {
  const checks = program.rules.map(rule => {
    const value = observation[rule.metric]
    const met = rule.comparison === "EQ" ? value === rule.threshold
      : rule.comparison === "GE" ? value >= rule.threshold : value <= rule.threshold
    return { ...rule, value, met }
  })
  return { verdict: checks.every(c => c.met) ? "PROCEED" : "HOLD", checks }
}
