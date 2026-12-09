/** Compile Son-owned criteria; the Spirit monitor emits measurements independently of them. */
import { isDeepStrictEqual } from "node:util"
import { Either, Schema } from "effect"
import type { KgBundle } from "./native-kg-bundle-domain.js"

const hash = Schema.String.pipe(Schema.pattern(/^[0-9a-f]{64}$/))
const choice = Schema.Literal("show", "validate", "bindings")
const Choice = Schema.Struct({
  case: Schema.NonEmptyString, plan_sha256: hash, trace_sha256: hash,
  observed: choice, masked: choice, rescued: choice, archived_choice: choice,
})
// Fixed inputs and intervention lineage. Choice outcomes stay outside this identity.
const ReplayIdentity = Schema.Struct({
  fingerprint_encoding: Schema.Literal("sha256(sorted-key UTF-8 JSON without whitespace)"),
  kernel_sha256: Schema.Struct({
    "semantic-context-activation-domain.js": hash, "semantic-context-domain.js": hash,
    "canonical-atom-v2-schema.js": hash,
  }),
  initial_content: hash, observed_content: hash, initial_state: hash, observed_state: hash,
  masked_state: hash, rescued_state: hash,
  updates: Schema.NonEmptyArray(Schema.Struct({
    step: Schema.Number.pipe(Schema.int(), Schema.positive()), candidate: choice, reward: Schema.Literal(0, 1),
    observed_outcome: hash, masked_outcome: hash, observed_parent: hash, masked_parent: hash,
    observed_state: hash, masked_state: hash,
  })),
})
const Receipt = Schema.Struct({
  ...ReplayIdentity.fields,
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
const NamedRow = Schema.Struct({ program: text }, Schema.Record({ key: Schema.String, value: Schema.Unknown }))
const Query = Schema.Struct({ bundleSha256: hash, result: Schema.Array(NamedRow) })
type Metric = "cases" | "changed" | "restored"
type Comparison = "GE" | "EQ" | "LE"
type Requirement = { metric: Metric; comparison: Comparison; threshold: number }

export const compileProgramEither = (reply: unknown, name: string, bundle: KgBundle) => Either.gen(function* () {
  const { bundleSha256, result } = yield* Schema.decodeUnknownEither(Query)(reply)
  const registered = new Set(bundle.relations.filter(e => e.from_uid === bundle.bundle_uid && e.type === "HAS_PROGRAM")
    .map(e => e.to_uid))
  const matches = bundle.nodes.filter(n => registered.has(n.uid) && n.properties["program_id"] === name &&
    n.properties["standard_graph_role"] === "BHG_PROGRAM")
  const selected = matches[0]
  if (!selected || matches.length !== 1) return yield* Either.left(new Error("missing or ambiguous registered program"))
  const rows = yield* Either.all(result.filter(row => row.program.value === name).map(row => Schema.decodeUnknownEither(RuleRow)(row)))
  const first = rows[0]
  if (!first) return yield* Either.left(new Error("program missing"))
  const rules: Requirement[] = []
  for (const row of rows) {
    const metric = row.metric.value, comparison = row.comparison.value
    if ((metric !== "cases" && metric !== "changed" && metric !== "restored") ||
        (comparison !== "GE" && comparison !== "EQ" && comparison !== "LE") ||
        row.archive.value !== first.archive.value || row.reference.value !== first.reference.value ||
        rules.some(r => r.metric === metric)) return yield* Either.left(new Error("unbound or ambiguous program rule"))
    rules.push({ metric, comparison, threshold: Number(row.threshold.value) })
  }
  // A join can omit an incomplete criterion. Reconcile with the actual REQUIRES edges before dispatch.
  const requirements = bundle.relations.filter(e => e.from_uid === selected.uid && e.type === "REQUIRES")
  const nodes = new Map(bundle.nodes.map(n => [n.uid, n.properties]))
  const pending = new Map<string, Requirement>(rules.map(rule => [rule.metric, rule]))
  for (const edge of requirements) {
    const fields = nodes.get(edge.to_uid)
    const metric = fields?.["metric"]
    const rule = typeof metric === "string" ? pending.get(metric) : undefined
    if (!fields || !rule || fields["scope"] !== first.scope.value || fields["comparison"] !== rule.comparison ||
        fields["threshold"] !== rule.threshold) return yield* Either.left(new Error("compiled criterion differs from the program graph"))
    pending.delete(rule.metric)
  }
  if (pending.size || first.scope.value !== selected.properties["scope"] ||
      first.archive.value !== selected.properties["archive_sha256"] ||
      first.reference.value !== selected.properties["reference_sha256"]) return yield* Either.left(new Error("query does not match the selected program"))
  const knowledge = bundle.relations.filter(e => e.from_uid === selected.uid && e.type === "USES_KNOWLEDGE")
  const link = knowledge[0]
  const record = link && nodes.get(link.to_uid)
  if (knowledge.length !== 1 || !link || !record || record["standard_graph_role"] !== "BHG_DOMAIN_KNOWLEDGE" ||
      record["scope"] !== first.scope.value || record["source_sha256"] !== first.reference.value ||
      (selected.properties["basis"] !== undefined && selected.properties["basis"] !== record["source_path"])) {
    return yield* Either.left(new Error("program does not bind one matching domain knowledge source"))
  }
  return { name, uid: selected.uid, knowledgeUid: link.to_uid, revision: bundleSha256, scope: first.scope.value, archive: first.archive.value,
    reference: first.reference.value, executor: first.executor.value, judge: first.judge.value,
    observer: first.observer.value, controller: first.controller.value, monitor: first.monitor.value, rules }
})

export const observeChoicesEither = (value: unknown, basis: unknown, archive: string) => Either.gen(function* () {
  const { choices, ...identity } = yield* Schema.decodeUnknownEither(Receipt)(value)
  const { choices: archivedChoices, ...archivedIdentity } = yield* Schema.decodeUnknownEither(Receipt)(basis)
  if (!isDeepStrictEqual(identity.kernel_sha256, archivedIdentity.kernel_sha256)) {
    return yield* Either.left(new Error("native kernel revision differs from reference"))
  }
  if (!isDeepStrictEqual(identity, archivedIdentity)) return yield* Either.left(new Error("replay identity or W update lineage differs from reference"))
  const expected = new Map(archivedChoices.map(row => [row.case, row]))
  if (identity.archive_sha256 !== archive || !expected.size ||
      archivedChoices.length !== expected.size || choices.length !== expected.size) {
    return yield* Either.left(new Error("archive or observation cohort mismatch"))
  }
  const seen = new Set<string>()
  let changed = 0, restored = 0
  for (const row of choices) {
    const ref = expected.get(row.case)
    if (!ref || seen.has(row.case) || ref.plan_sha256 !== row.plan_sha256 ||
        ref.trace_sha256 !== row.trace_sha256 || ref.archived_choice !== row.archived_choice) {
      return yield* Either.left(new Error("missing, duplicated, or unbound observation"))
    }
    seen.add(row.case)
    if (row.observed !== row.masked) changed++
    if (row.rescued === row.observed && row.observed === row.archived_choice) restored++
  }
  return { cases: seen.size, changed, restored }
})

// Preserve the synchronous public callers while the CLI consumes typed failures directly.
export const compileProgram = (reply: unknown, name: string, bundle: KgBundle) =>
  Either.getOrThrowWith(compileProgramEither(reply, name, bundle), error => error)
export const observeChoices = (value: unknown, basis: unknown, archive: string) =>
  Either.getOrThrowWith(observeChoicesEither(value, basis, archive), error => error)

export function judge(program: ReturnType<typeof compileProgram>, observation: ReturnType<typeof observeChoices>) {
  const checks = program.rules.map(rule => {
    const value = observation[rule.metric]
    const met = rule.comparison === "EQ" ? value === rule.threshold
      : rule.comparison === "GE" ? value >= rule.threshold : value <= rule.threshold
    return { ...rule, value, met }
  })
  return { verdict: checks.every(c => c.met) ? "PROCEED" : "HOLD", checks }
}
