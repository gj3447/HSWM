/** Pair native readbacks with the measured oracle and the lower forecast for each original input. */
import { isDeepStrictEqual } from "node:util"
import { Either, Schema } from "effect"
import type { compileProgram } from "./bhgman-program.js"

type Program = NonNullable<ReturnType<typeof compileProgram>["recovery"]>
const digest = Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/))
const branch = Schema.Literal("bias", "contextual")
const arm = Schema.Literal("frozen", "legacy", "new")
const integer = Schema.Number.pipe(Schema.int(), Schema.nonNegative())
const key = Schema.Struct({ "@id": Schema.String })
const lower = Schema.Struct({ branch, predictsPass: Schema.Boolean, lowerTrace: digest })
const population = Schema.Struct({
  cohort: Schema.Struct({ audit: Schema.Array(Schema.Struct({ "@id": Schema.String, sourceSha256: digest,
    forecasts: Schema.Struct({ fixed: lower, fixedContextual: lower }) })) }),
  checks: Schema.Array(Schema.Struct({ source: key, commonjs: Schema.Boolean, module: Schema.Boolean })),
})
const state = Schema.Struct({ revision: integer, policySha256: digest, head: digest,
  feedbackSha256: Schema.NullOr(digest), visits: Schema.Array(integer) })
const read = Schema.Struct({ sha: digest, revision: integer, policy: digest, branch,
  prediction: Schema.Literal("0","1"), upperTrace: digest, lowerTrace: digest, request: digest })
const reference = Schema.Struct({
  study: Schema.Literal("ONLINE_UPPER_W_WITH_RECORDED_LOWER_FORECASTS"),
  processWitness: Schema.Literal("SPAWNED_PID_AND_PARENT_MATCH"), "prov:used": Schema.Array(key),
  newModelCalls: Schema.Literal(0), sharedWrites: Schema.Literal(0),
  workers: Schema.Array(Schema.Struct({ arm: Schema.Literal("base","frozen","legacy","new"),
    phase: Schema.Literal("warm","fit","audit"), start: state, end: state, rows: Schema.Array(read) })),
  checkerResults: Schema.Array(Schema.Struct({ sha: digest, commonjs: Schema.Boolean, module: Schema.Boolean })),
})
const term = <A extends string>(value: Schema.Schema<A>) => Schema.Struct({ kind: Schema.Literal("literal"), value })
const bool = Schema.Struct({ kind: Schema.Literal("literal"), value: Schema.Literal("true","false"),
  datatype: Schema.Literal("http://www.w3.org/2001/XMLSchema#boolean") })
const revision = Schema.Struct({ kind: Schema.Literal("literal"), value: Schema.String.pipe(Schema.pattern(/^(0|[1-9][0-9]*)$/)),
  datatype: Schema.Literal("http://www.w3.org/2001/XMLSchema#integer") })
const queryRow = Schema.Struct({ sha: term(digest), arm: term(arm), revision, policy: term(digest), head: term(digest),
  branch: term(branch), prediction: bool, commonjs: bool, module: bool, request: term(digest),
  upperTrace: term(digest), lowerTrace: term(digest) })
const fail = (message: string) => Either.left(new Error(message))

export const observeRecovery = (raw: unknown, receipt: unknown, cohort: unknown, cohortSha256: string, program: Program) =>
  Either.gen(function* () {
    const rows = yield* Schema.decodeUnknownEither(Schema.Array(queryRow))(raw)
    const ref = yield* Schema.decodeUnknownEither(reference)(receipt)
    const original = yield* Schema.decodeUnknownEither(population)(cohort)
    if (![cohortSha256, program.protocolSha256].every(pin => ref["prov:used"].some(entity => entity["@id"] === "urn:sha256:" + pin)))
      return yield* fail("study does not bind the selected population and protocol")
    const cases = new Map(original.cohort.audit.map(c => [c.sourceSha256, c]))
    const oracle = new Map(original.checks.map(c => [c.source["@id"], c]))
    const measured = new Map(ref.checkerResults.map(o => [o.sha, o]))
    if (cases.size === 0 || original.cohort.audit.length !== cases.size || new Set(original.cohort.audit.map(c => c["@id"])).size !== cases.size ||
        original.checks.length !== cases.size || oracle.size !== cases.size || measured.size !== ref.checkerResults.length)
      return yield* fail("incomplete or duplicated original population")
    const runs = new Map(ref.workers.map(r => [r.arm + "/" + r.phase, r]))
    const warm = runs.get("base/warm")
    if (!warm || runs.size !== 6 || ref.workers.length !== runs.size) return yield* fail("ambiguous training or fresh evaluation process")
    const scores = new Map<string, Map<string, boolean>>()
    for (const a of ["frozen", "legacy", "new"] as const) {
      const audit = runs.get(a + "/audit"), fit = runs.get(a + "/fit")
      const expected = a === "frozen" ? warm.end : fit?.end
      if (!audit || !expected || (a !== "frozen" && (!fit || !isDeepStrictEqual(fit.start, warm.end))) ||
          !isDeepStrictEqual(audit.start, expected) || !isDeepStrictEqual(audit.start, audit.end))
        return yield* fail("evaluation did not reopen the expected writer head")
      const reads = new Map(audit.rows.map(row => [row.sha, row]))
      const selected = rows.filter(r => r.arm.value === a)
      if (reads.size !== cases.size || audit.rows.length !== cases.size || selected.length !== cases.size)
        return yield* fail("missing or duplicated arm observations")
      const correct = new Map<string, boolean>()
      for (const q of selected) {
        const sha = q.sha.value, c = cases.get(sha), r = reads.get(sha), o = c && oracle.get(c["@id"]), m = measured.get(sha)
        if (!c || !r || !o || !m || correct.has(sha) || m.commonjs !== o.commonjs || m.module !== o.module ||
            (q.commonjs.value === "true") !== o.commonjs || (q.module.value === "true") !== o.module)
          return yield* fail("unpaired source, goal or oracle")
        const predicted = q.prediction.value === "true"
        const prior = r.branch === "bias" ? c.forecasts.fixed : c.forecasts.fixedContextual
        if (r.revision !== audit.start.revision || r.policy !== audit.start.policySha256 || q.revision.value !== String(r.revision) ||
            q.policy.value !== r.policy || q.head.value !== audit.start.head || q.branch.value !== r.branch ||
            q.upperTrace.value !== r.upperTrace || q.lowerTrace.value !== r.lowerTrace || q.request.value !== r.request ||
            predicted !== (r.prediction === "1") || r.branch !== prior.branch || r.lowerTrace !== prior.lowerTrace ||
            predicted !== prior.predictsPass) return yield* fail("workspace forecast, source delegate or native policy read differs")
        correct.set(sha, predicted === o[program.goal])
      }
      scores.set(a, correct)
    }
    const treatment = scores.get(program.treatment), control = scores.get(program.control)
    if (!treatment || !control) return yield* fail("paired arms missing")
    let gained = 0, lost = 0, treatmentCorrect = 0, controlCorrect = 0
    for (const [sha, after] of treatment) {
      const before = control.get(sha)
      if (before === undefined) return yield* fail("paired control missing")
      if (before) controlCorrect++
      if (after) treatmentCorrect++
      if (after && !before) gained++
      if (!after && before) lost++
    }
    return { cases: cases.size, gained, lost, treatmentCorrect, controlCorrect }
  })

const supportRow = Schema.Struct({ sha: term(digest), partition: term(Schema.Literal("adapt","audit")),
  inside: revision, commonjs: bool, module: bool })
const forecast = Schema.Struct({ prediction: Schema.Literal("0","1"), trace:digest })
const trainSource = Schema.Struct({ rows: Schema.Array(Schema.Struct({ sha: digest, inside: Schema.Literal(0,1),
  recordedExit: Schema.Literal(0,1), forecasts: Schema.Struct({ bias: Schema.optional(forecast), contextual: Schema.optional(forecast) }) })) })
const heldCases = Schema.Struct({ cohort: Schema.Struct({ audit: Schema.Array(Schema.Struct({
  sourceSha256: digest, insideTemplate: Schema.Literal(0,1), forecasts: Schema.Struct({ fixed: lower, fixedContextual: lower }),
})) }) })

/** Enumerate the four possible deterministic routings on these two distinct feature vectors. */
export const observeFeatureSupport = (raw: unknown, training: unknown, trainingPin: string, holdout: unknown,
  receipt: unknown, goal: Program["goal"]) => Either.gen(function* () {
  const selected = yield* Schema.decodeUnknownEither(Schema.Array(supportRow))(raw)
  const train = yield* Schema.decodeUnknownEither(trainSource)(training)
  const held = yield* Schema.decodeUnknownEither(heldCases)(holdout)
  const ref = yield* Schema.decodeUnknownEither(reference)(receipt)
  if (!ref["prov:used"].some(k => k["@id"] === "urn:sha256:" + trainingPin)) return yield* fail("wrong training source for feature diagnosis")
  const fit = ref.workers.find(run => run.phase === "fit" && run.arm === "new")
  const legacy = ref.workers.find(run => run.phase === "fit" && run.arm === "legacy")
  if (!fit || !legacy) return yield* fail("missing fitted population")
  const fitHashes = new Set(fit.rows.map(r => r.sha))
  const fitSources = new Map(train.rows.map(r => [r.sha,r]))
  const oracles = new Map(ref.checkerResults.map(r => [r.sha, r]))
  if (fitSources.size !== train.rows.length || oracles.size !== ref.checkerResults.length ||
      !isDeepStrictEqual(fit.rows.map(r=>r.sha), legacy.rows.map(r=>r.sha))) return yield* fail("training phase or oracle identity differs")
  for (const run of [fit,legacy]) {
    for (const row of run.rows) {
      const source = fitSources.get(row.sha), observed = source?.forecasts[row.branch], label = oracles.get(row.sha)
      if (!source || !observed || !label || (source.recordedExit === 0) !== label.commonjs ||
          observed.trace !== row.lowerTrace || observed.prediction !== row.prediction)
        return yield* fail("training source observation or delegate differs")
    }
  }
  const expected = new Map<string, { partition: "adapt" | "audit"; inside: number; bias: boolean; contextual: boolean }>()
  for (const row of train.rows.filter(r => fitHashes.has(r.sha))) {
    if (!row.forecasts.bias || !row.forecasts.contextual || expected.has(row.sha)) return yield* fail("missing paired training forecasts")
    expected.set(row.sha, { partition:"adapt", inside:row.inside, bias:row.forecasts.bias.prediction === "1",
      contextual:row.forecasts.contextual.prediction === "1" })
  }
  if (expected.size !== fitHashes.size || fitHashes.size !== fit.rows.length) return yield* fail("incomplete adaptation cohort")
  for (const row of held.cohort.audit) {
    if (expected.has(row.sourceSha256) || row.forecasts.fixed.branch !== "bias" || row.forecasts.fixedContextual.branch !== "contextual")
      return yield* fail("duplicate input or mixed lower delegates")
    expected.set(row.sourceSha256, { partition:"audit", inside:row.insideTemplate, bias:row.forecasts.fixed.predictsPass,
      contextual:row.forecasts.fixedContextual.predictsPass })
  }
  const seen = new Set<string>()
  const measured = []
  for (const q of selected) {
    const sha = q.sha.value, source = expected.get(sha), o = oracles.get(sha)
    if (!source || !o || seen.has(sha) || q.partition.value !== source.partition || q.inside.value !== String(source.inside) ||
        (q.module.value === "true") !== o.module || (q.commonjs.value === "true") !== o.commonjs)
      return yield* fail("feature, partition or oracle differs from original input")
    seen.add(sha)
    measured.push({ ...source, label:o[goal] })
  }
  if (seen.size !== expected.size || !fitHashes.size || !held.cohort.audit.length) return yield* fail("incomplete feature observation")
  const table = []
  for (const active of ["bias","contextual"] as const) {
    for (const template of ["bias","contextual"] as const) {
      let fitCorrect = 0, auditCorrect = 0
      for (const row of measured) {
        const correct = row[row.inside === 0 ? active : template] === row.label
        if (row.partition === "adapt") fitCorrect += Number(correct)
        else auditCorrect += Number(correct)
      }
      table.push({ active, template, fitCorrect, auditCorrect })
    }
  }
  const bestFit = Math.max(...table.map(r => r.fitCorrect))
  const atBestFit = table.filter(r => r.fitCorrect === bestFit).map(r => r.auditCorrect)
  return { fitCases:fitHashes.size, auditCases:held.cohort.audit.length, table, bestFit,
    auditRangeAtBestFit:[Math.min(...atBestFit), Math.max(...atBestFit)], bestAudit:Math.max(...table.map(r => r.auditCorrect)),
    bestJoint:Math.max(...table.map(r => r.fitCorrect + r.auditCorrect)) }
})
