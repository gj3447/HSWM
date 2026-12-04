import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { CanonicalAtomV2DurableRuntime, makeCanonicalAtomV2DurableRuntimeFileLayer } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-runtime.js"
import { canonicalAtomV2SchemaContentBytes, decodeCanonicalAtomV2SchemaContent } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-content-bound.js"
import { NodePosixServicesLive } from "../../src/hswm/effect-runtime/src/effect-posix-services.js"
import { executeWorkspaceActivation, seedWorkspaceActivation, workspaceActivationSchema, WORKSPACE_QUERY_OPERATORS, WORKSPACE_OPERATORS, WORKSPACE_QUERY_ONLY_OPERATORS, workspaceQueryUnanswered,
  type WorkspaceActivationSource } from "../../src/hswm/effect-runtime/src/workspace-activation-runtime.js"
import { answerWorkspaceCountQuery, answerWorkspaceQuery, evaluateWorkspaceCountQuery, HSWM_COUNT_QUERY_PATTERN, HSWM_COUNT_QUERY_RULE,
  HSWM_WORKSPACE_QUERY_PATTERN, HSWM_WORKSPACE_QUERY_V3_CONTRACT, HSWM_WORKSPACE_QUERY_V3_PATTERN, HSWM_WORKSPACE_QUERY_V3_RULE, HSWM_COUNT_UNIT_REPAIR_CONTRACT, HSWM_QUERY_GROUNDING_CONTRACT, HSWM_WORKSPACE_QUERY_V4_CONTRACT, HSWM_WORKSPACE_QUERY_V4_PATTERN, HSWM_WORKSPACE_QUERY_V4_RULE, evaluateWorkspaceReachQuery, workspaceGraph, workspaceCountQueryUngrounded, parseWorkspaceCountQuery, parseWorkspaceQuery, workspaceQueryPattern, workspaceQuerySegmentLabels } from "../../src/hswm/effect-runtime/src/workspace-query-domain.js"
import { contextHash } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"
import { workspaceSourceUnits } from "../../src/hswm/effect-runtime/src/workspace-source-units-domain.js"
import { kgSha256 } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { unwrap } from "./semantic-context-fixture.js"

const evidence = "# Part\n[p01]\nLLM llm LLMs agent-LLM HKG\n[p02]\nAgent agents AGENT x\n"
const options = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4 }

it("parses only the closed grammar and keeps UNSUPPORTED distinct from malformed output", () => {
  expect(unwrap(parseWorkspaceCountQuery("COUNT OCCURRENCE PREFIX llm IN p01"))).toEqual({ unit: "OCCURRENCE", kind: "PREFIX", value: "llm", minLength: 0, segment: "p01" })
  expect(unwrap(parseWorkspaceCountQuery("COUNT DISTINCT MIN_LENGTH 5"))).toEqual({ unit: "DISTINCT", kind: "MIN_LENGTH", value: "", minLength: 5, segment: null })
  expect(unwrap(parseWorkspaceCountQuery(" UNSUPPORTED "))).toBeNull()
  for (const bad of ["TWO", "COUNT OCCURRENCE PREFIX A|E|I", "COUNT ALL OCCURRENCE", "COUNT DISTINCT MIN_LENGTH 0", "COUNT DISTINCT ALL_CAPS IN"])
    expect(Either.isLeft(parseWorkspaceCountQuery(bad))).toBe(true)
  expect(new RegExp(HSWM_COUNT_QUERY_PATTERN).test("COUNT DISTINCT CONTAINS gen IN part-2")).toBe(true)
  expect(HSWM_COUNT_QUERY_RULE).toContain("UNSUPPORTED")
})

it("evaluates extension in code: multiset vs set, case, segments and word boundaries", () => {
  const q = (line: string) => unwrap(evaluateWorkspaceCountQuery(evidence, unwrap(parseWorkspaceCountQuery(line))!)).count
  expect(q("COUNT OCCURRENCE PREFIX llm IN p01")).toBe(4) // LLM, llm, LLMs, LLM after the hyphen
  expect(q("COUNT DISTINCT PREFIX llm IN p01")).toBe(2)
  expect(q("COUNT OCCURRENCE ALL_CAPS IN p01")).toBe(3)
  expect(q("COUNT DISTINCT CONTAINS gen")).toBe(2) // agent, agents; one-letter x is not a word
  expect(q("COUNT OCCURRENCE MIN_LENGTH 6 IN p02")).toBe(1)
  expect(Either.isLeft(evaluateWorkspaceCountQuery(evidence, unwrap(parseWorkspaceCountQuery("COUNT DISTINCT ALL_CAPS IN p09"))!))).toBe(true)
})

it("answers only when the interpreted count is one of the closed options", () => {
  expect(answerWorkspaceCountQuery(evidence, "COUNT DISTINCT PREFIX llm IN p01", options)).toMatchObject({ status: "ANSWERED", count: 2, answer: "TWO" })
  expect(answerWorkspaceCountQuery(evidence, "COUNT OCCURRENCE MIN_LENGTH 2", options)).toMatchObject({ status: "NO_OPTION", count: 10, answer: null })
  expect(answerWorkspaceCountQuery(evidence, "UNSUPPORTED", options)).toMatchObject({ status: "UNSUPPORTED", answer: null })
  expect(answerWorkspaceCountQuery(evidence, "THREE", options)).toMatchObject({ status: "INVALID_QUERY", answer: null })
  expect(answerWorkspaceCountQuery(evidence, null, options).status).toBe("NOT_EXECUTED")
  expect(answerWorkspaceCountQuery(evidence, "COUNT OCCURRENCE ALL_CAPS IN p02").answer).toBe("1")
  expect(answerWorkspaceCountQuery(evidence, "COUNT OCCURRENCE ALL_CAPS IN p02", { A: 1, B: 1 }).status).toBe("NO_OPTION")
})

const source = (sourceText = evidence): WorkspaceActivationSource => {
  const bytes = new TextEncoder().encode(sourceText).byteLength
  const binding = { contract: "hswm-workspace-source-consumer/v1", entryId: "query", title: "query", document: "docs/query.md",
    activationSha256: kgSha256(sourceText), activationBytes: bytes, selection: { kind: "COMPLETE_DOCUMENT" as const, unitId: null, startByte: 0, endByte: bytes },
    documentSha256: kgSha256(sourceText), documentBytes: bytes, bundle: "ontology/test.json", bundleSha256: "0".repeat(64),
    historicalSourceOnly: false, route: [], authority: "SECONDARY_AI_CURRENT_CHECKOUT_OBSERVATION_NOT_HISTORICAL_REPIN" }
  return { binding, sourceText, documentText: sourceText, units: workspaceSourceUnits(sourceText), observations: [], sourceId: contextHash(binding) }
}
const schemaBytes = unwrap(canonicalAtomV2SchemaContentBytes(workspaceActivationSchema))
const schemaHash = unwrap(decodeCanonicalAtomV2SchemaContent(schemaBytes)).binding.content.sha256
const layer = (root: string) => makeCanonicalAtomV2DurableRuntimeFileLayer(root, "workspace-source", schemaBytes, [{
  authorizationRef: "workspace-source-operator", schemaVersion: workspaceActivationSchema.schemaVersion, schemaContentSha256: schemaHash, scopes: ["read-reason-source"] }])
const reply = (prediction: string) => Effect.succeed(new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ prediction, uncertainty: "fixture" }) } }] })))

it("learns across extract/explain/query from interpreted outcomes and exploits the learned query operator", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-query-"))
  try {
    await Effect.runPromise(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedWorkspaceActivation(runtime, source(), { operators: WORKSPACE_QUERY_OPERATORS })
      const seen: Array<{ operator: string; shown: string | null }> = []
      const ports = {
        // Scripted model: the query rule yields a query line; other operators guess a wrong code.
        http: { postJson: (r: { body: Uint8Array }) => reply(new TextDecoder().decode(r.body).includes("hswm-count-query/v1") ? "COUNT DISTINCT PREFIX llm IN p01" : "FOUR") },
        admit: (p: { candidate: unknown }) => runtime.submit(p.candidate),
        evaluate: (execution: { selection: { candidateId: string }; trace: { prediction: string } | null }) => {
          seen.push({ operator: execution.selection.candidateId, shown: execution.trace?.prediction ?? null })
          return Effect.succeed({ reward: Number(execution.trace?.prediction === "TWO"), observed: "TWO", source: "FIXTURE_ORACLE", continue: true })
        }
      }
      const request = { question: "p01: how many distinct words start with llm? ONE, TWO, THREE or FOUR", intent: "EXPLAIN" as const,
        cell: { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NOT_PROVIDER", max_tokens: 64 }, numericOptions: options }
      const train = []
      for (let i = 0; i < 6; i++) train.push(yield* executeWorkspaceActivation(runtime, source(), { ...request, mode: "TRAIN" }, ports))
      expect(train.some(r => r.operator === "query") && train.some(r => r.operator !== "query")).toBe(true) // explored, then exploited
      const q = train.find(r => r.operator === "query")!
      expect(q.status).toBe("UPDATED")
      expect(q.execution.trace?.prediction).toBe("COUNT DISTINCT PREFIX llm IN p01") // raw intension is preserved
      expect(q.queryAnswer).toMatchObject({ status: "ANSWERED", count: 2, answer: "TWO" })
      expect(q.answer).toBe("TWO")
      expect(q.assessment.reward).toBe(1)
      expect(q.assessment.source).toMatch(/^WORKSPACE_COUNT_QUERY_INTERPRETER:/)
      expect(seen.filter(s => s.operator === "query").every(s => s.shown === "TWO")).toBe(true) // caller judged the extension
      expect(train.filter(r => r.operator !== "query").every(r => r.assessment.reward === 0 && r.queryAnswer === null)).toBe(true)
      const audit = yield* executeWorkspaceActivation(runtime, source(), { ...request, mode: "AUDIT" }, ports)
      expect(audit.status).toBe("AUDITED")
      expect(audit.operator).toBe("query")
      expect(audit.answer).toBe("TWO")
      expect(audit.execution.selection.policyKey.revisionId).toBe(6)
    }).pipe(Effect.provide(layer(root)), Effect.provide(NodePosixServicesLive)))
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 120000)

it("withholds positive reward from an unanswerable query and keeps legacy partitions on two operators", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-query-"))
  const legacy = mkdtempSync(join(tmpdir(), "workspace-query-legacy-"))
  try {
    await Effect.runPromise(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedWorkspaceActivation(runtime, source(), { operators: WORKSPACE_QUERY_OPERATORS })
      const ports = {
        http: { postJson: () => reply("COUNT OCCURRENCE MIN_LENGTH 2") }, // count 10 (heading word included) is not an option
        admit: (p: { candidate: unknown }) => runtime.submit(p.candidate),
        evaluate: () => Effect.succeed({ reward: 1, observed: "caller says yes", source: "FIXTURE_ORACLE", continue: true })
      }
      const request = { question: "count", intent: "EXPLAIN" as const, mode: "TRAIN" as const, numericOptions: options,
        cell: { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NOT_PROVIDER", max_tokens: 64 } }
      let result = yield* executeWorkspaceActivation(runtime, source(), request, ports)
      while (result.operator !== "query") result = yield* executeWorkspaceActivation(runtime, source(), request, ports)
      expect(result.queryAnswer?.status).toBe("NO_OPTION")
      expect(result.answer).toBeNull()
      expect(result.assessment.reward).toBe(0)
      expect(JSON.parse(result.assessment.observed).queryAnswer.count).toBe(10)
      expect(Either.isLeft(yield* Effect.either(seedWorkspaceActivation(runtime, source(), { operators: ["query"] as never })))).toBe(true)
    }).pipe(Effect.provide(layer(root)), Effect.provide(NodePosixServicesLive)))
    await Effect.runPromise(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedWorkspaceActivation(runtime, source())
      expect((yield* runtime.snapshot).canonical.atoms.some(a => a.key.atomUid === "rule:query")).toBe(false)
      const result = yield* executeWorkspaceActivation(runtime, source(), { question: "q", intent: "EXPLAIN", mode: "TRAIN",
        cell: { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NOT_PROVIDER", max_tokens: 64 } }, {
        http: { postJson: () => reply("x") }, admit: (p: { candidate: unknown }) => runtime.submit(p.candidate),
        evaluate: () => Effect.succeed({ reward: 0, observed: "x", source: "FIXTURE_ORACLE", continue: true }) })
      expect(["extract", "explain"]).toContain(result.operator)
      expect(result.queryAnswer).toBeNull()
    }).pipe(Effect.provide(layer(legacy)), Effect.provide(NodePosixServicesLive)))
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(legacy, { recursive: true, force: true }) }
}, 120000)

it("v2 selects the one declared option term that is (not) written, and refuses undeclared or ambiguous selections", () => {
  const terms = { OPT_A: "LLMs", OPT_B: "HKG", OPT_C: "Reluvator", OPT_D: "agent-LLM" }
  expect(unwrap(parseWorkspaceQuery("SELECT ABSENT IN p01"))).toEqual({ kind: "SELECT", polarity: "ABSENT", segment: "p01" })
  expect(unwrap(parseWorkspaceQuery("COUNT DISTINCT ALL_CAPS"))).toMatchObject({ unit: "DISTINCT", kind: "ALL_CAPS" })
  expect(new RegExp(HSWM_WORKSPACE_QUERY_PATTERN).test("SELECT PRESENT")).toBe(true)
  expect(answerWorkspaceQuery(evidence, "SELECT ABSENT IN p01", { optionTerms: terms })).toMatchObject({ status: "ANSWERED", answer: "OPT_C" })
  expect(answerWorkspaceQuery(evidence, "SELECT ABSENT IN p02", { optionTerms: terms }).status).toBe("NO_OPTION") // all four absent from p02
  expect(answerWorkspaceQuery(evidence, "SELECT PRESENT", { optionTerms: { A: "Agent agents", B: "zzz" } })).toMatchObject({ status: "ANSWERED", answer: "A" })
  expect(answerWorkspaceQuery(evidence, "SELECT ABSENT IN p01").status).toBe("NO_OPTION") // no declared terms
  expect(answerWorkspaceQuery(evidence, "COUNT DISTINCT PREFIX llm IN p01", { optionTerms: terms }).status).toBe("NO_OPTION") // a count cannot answer term options
  expect(answerWorkspaceQuery(evidence, "COUNT DISTINCT PREFIX llm IN p01", { numericOptions: options })).toMatchObject({ status: "ANSWERED", answer: "TWO" })
})

it("a v2 partition learns from declared answer structure: query for declared options, extract/explain otherwise", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-query-v2-"))
  try {
    await Effect.runPromise(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedWorkspaceActivation(runtime, source(), { operators: WORKSPACE_QUERY_OPERATORS, profile: "v2" })
      const cell = { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NOT_PROVIDER", max_tokens: 64 }
      const kinds = {
        count: { question: "p01 distinct llm words?", numericOptions: options, expected: "TWO", query: "COUNT DISTINCT PREFIX llm IN p01", guess: "FOUR" },
        select: { question: "which is not written on p01?", optionTerms: { OPT_A: "LLMs", OPT_B: "HKG", OPT_C: "Reluvator" }, expected: "OPT_C", query: "SELECT ABSENT IN p01", guess: "OPT_A" },
        other: { question: "what is the part title?", expected: "Part", query: "UNSUPPORTED", guess: "Part" }
      }
      const run = (k: keyof typeof kinds, mode: "TRAIN" | "AUDIT") => {
        const item = kinds[k]
        return executeWorkspaceActivation(runtime, source(), { question: item.question, intent: "EXPLAIN", mode, cell,
          ...("numericOptions" in item ? { numericOptions: item.numericOptions } : {}), ...("optionTerms" in item ? { optionTerms: item.optionTerms } : {}) }, {
          http: { postJson: (r: { body: Uint8Array }) => reply(new TextDecoder().decode(r.body).includes("hswm-workspace-query/v2") ? item.query : item.guess) },
          admit: (p: { candidate: unknown }) => runtime.submit(p.candidate),
          evaluate: (execution: { trace: { prediction: string } | null }) => Effect.succeed({ reward: Number(execution.trace?.prediction === item.expected), observed: item.expected, source: "FIXTURE_ORACLE", continue: true })
        })
      }
      for (let i = 0; i < 5; i++) for (const k of ["count", "select", "other"] as const) yield* run(k, "TRAIN")
      const audited = { count: yield* run("count", "AUDIT"), select: yield* run("select", "AUDIT"), other: yield* run("other", "AUDIT") }
      expect(audited.count.operator).toBe("query")
      expect(audited.count.answer).toBe("TWO")
      expect(audited.select.operator).toBe("query")
      expect(audited.select.answer).toBe("OPT_C")
      expect(audited.other.operator).not.toBe("query")
      expect(audited.other.answer).toBe("Part")
    }).pipe(Effect.provide(layer(root)), Effect.provide(NodePosixServicesLive)))
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 300000)

it("rejects declared option terms on a v1 partition", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-query-v1-"))
  try {
    await Effect.runPromise(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedWorkspaceActivation(runtime, source(), { operators: WORKSPACE_OPERATORS })
      const bad = yield* Effect.either(executeWorkspaceActivation(runtime, source(), { question: "q", intent: "EXPLAIN", mode: "TRAIN", optionTerms: { A: "x" },
        cell: { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NOT_PROVIDER", max_tokens: 64 } }, {
        http: { postJson: () => reply("x") }, admit: (p: { candidate: unknown }) => runtime.submit(p.candidate),
        evaluate: () => Effect.succeed({ reward: 0, observed: "x", source: "FIXTURE_ORACLE", continue: true }) }))
      expect(Either.isLeft(bad)).toBe(true)
    }).pipe(Effect.provide(layer(root)), Effect.provide(NodePosixServicesLive)))
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 60000)

it("v3 (LinUCB + intent cues) separates term-declared items by the negation cue", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-query-v3-"))
  try {
    await Effect.runPromise(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedWorkspaceActivation(runtime, source(), { operators: WORKSPACE_QUERY_OPERATORS, profile: "v3" })
      const cell = { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NOT_PROVIDER", max_tokens: 64 }
      const terms = { OPT_A: "LLMs", OPT_B: "HKG", OPT_C: "Reluvator" }
      // Same declared structure (terms) for both: only the negation cue differs. SELECT fits the negation item only.
      const kinds = {
        negation: { question: "p01에 적혀 있지 않은 것은?", optionTerms: terms, expected: "OPT_C", query: "SELECT ABSENT IN p01", guess: "OPT_A" },
        hand: { question: "p01의 두 번째 항목 이름은?", optionTerms: terms, expected: "OPT_B", query: "SELECT PRESENT IN p01", guess: "OPT_B" },
        count: { question: "p01에서 llm으로 시작하는 서로 다른 단어는 몇 개인가?", numericOptions: options, expected: "TWO", query: "COUNT DISTINCT PREFIX llm IN p01", guess: "FOUR" }
      }
      const run = (k: keyof typeof kinds, mode: "TRAIN" | "AUDIT") => {
        const item = kinds[k]
        return executeWorkspaceActivation(runtime, source(), { question: item.question, intent: "EXPLAIN", mode, cell,
          ...("numericOptions" in item ? { numericOptions: item.numericOptions } : {}), ...("optionTerms" in item ? { optionTerms: item.optionTerms } : {}) }, {
          http: { postJson: (r: { body: Uint8Array }) => reply(new TextDecoder().decode(r.body).includes("hswm-workspace-query/v2") ? item.query : item.guess) },
          admit: (p: { candidate: unknown }) => runtime.submit(p.candidate),
          evaluate: (execution: { trace: { prediction: string } | null }) => Effect.succeed({ reward: Number(execution.trace?.prediction === item.expected), observed: item.expected, source: "FIXTURE_ORACLE", continue: true })
        })
      }
      for (let i = 0; i < 5; i++) for (const k of ["negation", "hand", "count"] as const) yield* run(k, "TRAIN")
      const audited = { negation: yield* run("negation", "AUDIT"), hand: yield* run("hand", "AUDIT"), count: yield* run("count", "AUDIT") }
      expect(audited.negation.execution.selection.source).toBe("CONTEXTUAL_BANDIT_NOT_NEURAL_MOE")
      expect([audited.negation.operator, audited.negation.answer]).toEqual(["query", "OPT_C"])
      expect(audited.hand.operator).not.toBe("query")
      expect(audited.hand.answer).toBe("OPT_B")
      expect([audited.count.operator, audited.count.answer]).toEqual(["query", "TWO"])
    }).pipe(Effect.provide(layer(root)), Effect.provide(NodePosixServicesLive)))
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 300000)

it("type-directed decoding admits only the query sort that fits the declared answer structure", () => {
  const num = new RegExp(workspaceQueryPattern({ numericOptions: options })), terms = new RegExp(workspaceQueryPattern({ optionTerms: { A: "x" } }))
  expect(num.test("COUNT DISTINCT PREFIX llm IN p01") && num.test("UNSUPPORTED") && !num.test("SELECT PRESENT IN p01")).toBe(true)
  expect(terms.test("SELECT ABSENT IN s22") && terms.test("UNSUPPORTED") && !terms.test("COUNT OCCURRENCE ALL_CAPS")).toBe(true)
  expect(workspaceQueryPattern({})).toBe(HSWM_WORKSPACE_QUERY_PATTERN)
  expect(workspaceQueryPattern({ numericOptions: options, optionTerms: { A: "x" } })).toBe(HSWM_WORKSPACE_QUERY_PATTERN)
  for (const line of ["COUNT DISTINCT PREFIX llm IN p01", "SELECT ABSENT IN s22", "UNSUPPORTED"]) // every typed line is a valid v2 line
    if (num.test(line) || terms.test(line)) expect(new RegExp(HSWM_WORKSPACE_QUERY_PATTERN).test(line)).toBe(true)
})

it("types segment names by the labels that actually carry text in the evidence", () => {
  const labels = workspaceQuerySegmentLabels(evidence)
  expect(labels).toEqual(["p01", "p02"]) // the heading "Part" is followed directly by [p01], so its own segment is empty
  const num = new RegExp(workspaceQueryPattern({ numericOptions: options }, labels))
  expect(num.test("COUNT DISTINCT PREFIX llm IN p01") && num.test("COUNT DISTINCT PREFIX llm") && num.test("UNSUPPORTED")).toBe(true)
  expect(num.test("COUNT DISTINCT PREFIX llm IN part-4") || num.test("COUNT DISTINCT PREFIX llm IN Part") || num.test("SELECT ABSENT IN p01")).toBe(false)
  const any = new RegExp(workspaceQueryPattern({}, labels))
  expect(any.test("SELECT ABSENT IN p02") && any.test("COUNT OCCURRENCE ALL_CAPS IN p01") && !any.test("SELECT ABSENT IN section-4")).toBe(true)
  expect(workspaceQueryPattern({ numericOptions: options }, ["bad label"])).toBe(workspaceQueryPattern({ numericOptions: options }))
})

it("query language v3 adds EXACT_LENGTH, VOWEL_START and MIN_OCCURRENCE and keeps v2 closed", () => {
  const v3 = (line: string) => answerWorkspaceQuery(evidence, line, { numericOptions: options }, "v3")
  expect([v3("COUNT OCCURRENCE EXACT_LENGTH 3 IN p01").answer, v3("COUNT DISTINCT EXACT_LENGTH 3 IN p01").answer]).toEqual(["FOUR", "TWO"])
  expect([v3("COUNT DISTINCT MIN_OCCURRENCE 2 IN p01").answer, v3("COUNT OCCURRENCE MIN_OCCURRENCE 2 IN p01").answer]).toEqual(["ONE", "THREE"])
  expect([v3("COUNT OCCURRENCE VOWEL_START IN p02").answer, v3("COUNT DISTINCT VOWEL_START IN p02").answer, v3("COUNT OCCURRENCE VOWEL_START").answer]).toEqual(["THREE", "TWO", "FOUR"])
  expect(v3("COUNT DISTINCT PREFIX llm IN p01")).toMatchObject({ contract: HSWM_WORKSPACE_QUERY_V3_CONTRACT, status: "ANSWERED", answer: "TWO" })
  expect(v3("COUNT OCCURRENCE MIN_OCCURRENCE 9 IN p01")).toMatchObject({ status: "NO_OPTION", count: 0 })
  expect(v3("COUNT OCCURRENCE MAX_LENGTH 3 IN p01").status).toBe("INVALID_QUERY")
  expect(v3("UNSUPPORTED").status).toBe("UNSUPPORTED")
  // A v2 partition does not silently accept the wider grammar; v2 lines are v3 lines.
  expect(answerWorkspaceQuery(evidence, "COUNT OCCURRENCE EXACT_LENGTH 3 IN p01", { numericOptions: options }).status).toBe("INVALID_QUERY")
  expect(Either.isLeft(parseWorkspaceQuery("COUNT DISTINCT VOWEL_START"))).toBe(true)
  for (const line of ["COUNT DISTINCT MIN_LENGTH 5", "SELECT ABSENT IN p01", "UNSUPPORTED"]) expect(new RegExp(HSWM_WORKSPACE_QUERY_V3_PATTERN).test(line) && new RegExp(HSWM_WORKSPACE_QUERY_PATTERN).test(line)).toBe(true)
  const typed = new RegExp(workspaceQueryPattern({ numericOptions: options }, workspaceQuerySegmentLabels(evidence), "v3"))
  expect([typed.test("COUNT DISTINCT MIN_OCCURRENCE 2 IN p01"), typed.test("COUNT DISTINCT MIN_OCCURRENCE 2 IN p09"), typed.test("SELECT ABSENT IN p01")]).toEqual([true, false, false])
  expect(new RegExp(workspaceQueryPattern({ numericOptions: options }, workspaceQuerySegmentLabels(evidence))).test("COUNT DISTINCT MIN_OCCURRENCE 2 IN p01")).toBe(false)
  expect(HSWM_WORKSPACE_QUERY_V3_RULE).toContain(HSWM_WORKSPACE_QUERY_V3_CONTRACT)
})

it("a partition seeded with query language v3 interprets v3 lines; a v2 partition rejects them", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-query-l3-")), older = mkdtempSync(join(tmpdir(), "workspace-query-l2-"))
  const cell = { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NOT_PROVIDER", max_tokens: 64 }
  const program = (queryLanguage: "v2" | "v3") => Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    yield* seedWorkspaceActivation(runtime, source(), { operators: WORKSPACE_QUERY_OPERATORS, profile: "v3", queryLanguage })
    const seen: string[] = []
    const run = (mode: "TRAIN" | "AUDIT") => executeWorkspaceActivation(runtime, source(), { question: "p01에서 두 번 이상 나오는 영어 단어는 몇 종류인가?", intent: "EXPLAIN", mode, cell, numericOptions: options }, {
      http: { postJson: (r: { body: Uint8Array }) => { const body = new TextDecoder().decode(r.body); seen.push(body.includes("hswm-workspace-query/v3") ? "v3" : body.includes("hswm-workspace-query/v2") ? "v2" : "other")
        return reply(body.includes("hswm-workspace-query/") ? "COUNT DISTINCT MIN_OCCURRENCE 2 IN p01" : "FOUR") } },
      admit: (p: { candidate: unknown }) => runtime.submit(p.candidate),
      evaluate: (execution: { trace: { prediction: string } | null }) => Effect.succeed({ reward: Number(execution.trace?.prediction === "ONE"), observed: "ONE", source: "FIXTURE_ORACLE", continue: true })
    })
    const rows = []
    for (let i = 0; i < 6; i++) rows.push(yield* run("TRAIN"))
    return { rows, seen, audit: yield* run("AUDIT") }
  })
  try {
    const wide = await Effect.runPromise(program("v3").pipe(Effect.provide(layer(root)), Effect.provide(NodePosixServicesLive)))
    expect(wide.seen).toContain("v3")
    expect(wide.seen).not.toContain("v2")
    expect(wide.rows.filter(r => r.operator === "query").every(r => r.queryAnswer?.status === "ANSWERED" && r.answer === "ONE")).toBe(true)
    expect([wide.audit.operator, wide.audit.answer]).toEqual(["query", "ONE"])
    const narrow = await Effect.runPromise(program("v2").pipe(Effect.provide(layer(older)), Effect.provide(NodePosixServicesLive)))
    expect(narrow.seen).not.toContain("v3")
    const asked = narrow.rows.filter(r => r.operator === "query")
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every(r => r.queryAnswer?.status === "INVALID_QUERY" && r.answer === null)).toBe(true)
    expect(narrow.audit.operator).not.toBe("query")
    const bad = await Effect.runPromiseExit(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedWorkspaceActivation(runtime, source(), { operators: WORKSPACE_QUERY_OPERATORS, profile: "v1", queryLanguage: "v3" })
    }).pipe(Effect.provide(layer(mkdtempSync(join(older, "x-")))), Effect.provide(NodePosixServicesLive)))
    expect(bad._tag).toBe("Failure")
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(older, { recursive: true, force: true }) }
}, 300000)

it("count unit repair answers with the other unit only when the stated unit misses the options", async () => {
  // p01: llm-prefixed words occur 4 times (LLM llm LLMs LLM) and are 2 distinct words.
  const ask = (line: string, opts: Record<string, number>, unitRepair = true) => answerWorkspaceQuery(evidence, line, { numericOptions: opts }, "v3", { unitRepair })
  expect(ask("COUNT DISTINCT PREFIX llm IN p01", { THREE: 3, FOUR: 4 })).toMatchObject({ status: "ANSWERED", answer: "FOUR", count: 4,
    repair: { contract: HSWM_COUNT_UNIT_REPAIR_CONTRACT, unit: "OCCURRENCE", statedCount: 2 } })
  expect(ask("COUNT OCCURRENCE PREFIX llm IN p01", { ONE: 1, TWO: 2 })).toMatchObject({ status: "ANSWERED", answer: "TWO", repair: { unit: "DISTINCT", statedCount: 4 } })
  // The stated unit wins whenever its count is a listed option, even if the other unit also is.
  const kept = ask("COUNT DISTINCT PREFIX llm IN p01", { TWO: 2, FOUR: 4 })
  expect([kept.answer, kept.repair]).toEqual(["TWO", undefined])
  expect(ask("COUNT DISTINCT PREFIX llm IN p01", { SEVEN: 7, EIGHT: 8 }).status).toBe("NO_OPTION")
  expect(ask("COUNT DISTINCT PREFIX llm IN p01", { THREE: 3, FOUR: 4 }, false)).toMatchObject({ status: "NO_OPTION", count: 2 })
  expect(answerWorkspaceQuery(evidence, "COUNT DISTINCT PREFIX llm IN p01", {}, "v3", { unitRepair: true })).toMatchObject({ status: "ANSWERED", answer: "2" })
  const root = mkdtempSync(join(tmpdir(), "workspace-query-unit-"))
  try {
    const out = await Effect.runPromise(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedWorkspaceActivation(runtime, source(), { operators: WORKSPACE_QUERY_OPERATORS, profile: "v3", queryLanguage: "v3", unitRepair: true })
      const prompts: string[] = []
      const run = (mode: "TRAIN" | "AUDIT") => executeWorkspaceActivation(runtime, source(), { question: "p01에서 llm으로 시작하는 영어 단어는 모두 몇 번 나오나?", intent: "EXPLAIN", mode,
        cell: { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NOT_PROVIDER", max_tokens: 64 }, numericOptions: { THREE: 3, FOUR: 4 } }, {
        http: { postJson: (r: { body: Uint8Array }) => { const body = new TextDecoder().decode(r.body); prompts.push(body)
          return reply(body.includes("hswm-workspace-query/") ? "COUNT DISTINCT PREFIX llm IN p01" : "THREE") } },
        admit: (p: { candidate: unknown }) => runtime.submit(p.candidate),
        evaluate: (execution: { trace: { prediction: string } | null }) => Effect.succeed({ reward: Number(execution.trace?.prediction === "FOUR"), observed: "FOUR", source: "FIXTURE_ORACLE", continue: true })
      })
      for (let i = 0; i < 6; i++) yield* run("TRAIN")
      return { audit: yield* run("AUDIT"), prompts }
    }).pipe(Effect.provide(layer(root)), Effect.provide(NodePosixServicesLive)))
    expect(out.prompts.some(p => p.includes(HSWM_COUNT_UNIT_REPAIR_CONTRACT))).toBe(true)
    expect([out.audit.operator, out.audit.answer, out.audit.queryAnswer?.repair?.unit]).toEqual(["query", "FOUR", "OCCURRENCE"])
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 300000)

it("query grounding refuses a count query whose argument is not written in the question or whose condition is a tautology", async () => {
  const q = "p01에서 'llm'으로 시작하는 5글자 영어 단어는 몇 번 나오나? ONE, TWO 중 하나."
  const ask = (line: string, question = q, opts: Record<string, number> | null = { ONE: 1, TWO: 2 }) =>
    answerWorkspaceQuery(evidence, line, opts ? { numericOptions: opts } : {}, "v3", { groundingQuestion: question })
  // Letters must be a whole ASCII run of the question, compared without case; an answer code is not question text.
  expect(ask("COUNT DISTINCT PREFIX LLM IN p01").status).toBe("ANSWERED")
  expect(ask("COUNT DISTINCT PREFIX ll IN p01")).toMatchObject({ status: "UNGROUNDED", answer: null, count: null, detail: "Query letters are not written in the question" })
  expect(ask("COUNT OCCURRENCE PREFIX ONE IN p01").status).toBe("UNGROUNDED")
  expect(ask("COUNT OCCURRENCE SUFFIX VOWEL IN p01", "p01에서 모음(a, e, i, o, u)으로 끝나는 영어 단어는 몇 번 나오나?", null).status).toBe("UNGROUNDED")
  // Numbers must be written as digits; the word definition makes MIN_LENGTH 1..2 and MIN_OCCURRENCE 1 true of every word.
  expect(ask("COUNT OCCURRENCE EXACT_LENGTH 5 IN p01", q, null).status).toBe("ANSWERED")
  expect(ask("COUNT OCCURRENCE EXACT_LENGTH 4 IN p01", q, null)).toMatchObject({ status: "UNGROUNDED", detail: "Query number is not written in the question" })
  expect(ask("COUNT OCCURRENCE MIN_LENGTH 5 IN p01", "p01에서 다섯 글자 이상인 영어 단어는 몇 번 나오나?", null).status).toBe("UNGROUNDED")
  expect(ask("COUNT OCCURRENCE MIN_LENGTH 2 IN p01", "p01에서 2글자 이하인 영어 단어는 몇 번 나오나?", null)).toMatchObject({ status: "UNGROUNDED", detail: "Query condition holds for every word" })
  expect(ask("COUNT DISTINCT MIN_OCCURRENCE 1 IN p01", "p01에서 1번만 나오는 영어 단어는 몇 가지인가?", null).status).toBe("UNGROUNDED")
  expect(ask("COUNT DISTINCT MIN_OCCURRENCE 2 IN p01", "p01에서 2번 이상 나오는 영어 단어는 몇 가지인가?", null).status).toBe("ANSWERED")
  // Predicates without an argument and SELECT are not checked; a swapped direction with a grounded literal is not detected.
  expect(ask("COUNT OCCURRENCE VOWEL_START IN p01", "p01에서 모음으로 끝나는 영어 단어는 몇 번 나오나?", null).status).toBe("ANSWERED")
  expect(ask("COUNT OCCURRENCE MIN_LENGTH 3 IN p01", "p01에서 3글자 이하인 영어 단어는 몇 번 나오나?", null).status).toBe("ANSWERED")
  expect(workspaceCountQueryUngrounded({ unit: "DISTINCT", kind: "ALL_CAPS", value: "", minLength: 0, segment: null }, "")).toBeNull()
  // Without the option nothing changes.
  expect(answerWorkspaceQuery(evidence, "COUNT OCCURRENCE MIN_LENGTH 2 IN p01", {}, "v3").status).toBe("ANSWERED")
  const root = mkdtempSync(join(tmpdir(), "workspace-query-ground-")), older = mkdtempSync(join(tmpdir(), "workspace-query-ground-v1-"))
  try {
    const out = await Effect.runPromise(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedWorkspaceActivation(runtime, source(), { operators: WORKSPACE_QUERY_OPERATORS, profile: "v3", queryLanguage: "v3", queryGrounding: true })
      const prompts: string[] = [], seen: Array<{ operator: string; status: string | null; answer: string | null }> = []
      for (let i = 0; i < 6; i++) {
        const r = yield* executeWorkspaceActivation(runtime, source(), { question: "p01에서 첫 글자만 대문자인 영어 단어는 모두 몇 번 나오나?", intent: "EXPLAIN", mode: "TRAIN",
          cell: { base_url: "https://fixture.invalid/v1", model: "SCRIPTED_NOT_PROVIDER", max_tokens: 64 } }, {
          http: { postJson: (r: { body: Uint8Array }) => { const body = new TextDecoder().decode(r.body); prompts.push(body)
            return reply(body.includes("hswm-workspace-query/") ? "COUNT OCCURRENCE MIN_LENGTH 2 IN p01" : "3") } },
          admit: (p: { candidate: unknown }) => runtime.submit(p.candidate),
          evaluate: (execution: { trace: { prediction: string } | null }) => Effect.succeed({ reward: Number(execution.trace?.prediction === "9"), observed: "9", source: "FIXTURE_ORACLE", continue: true })
        })
        seen.push({ operator: r.operator, status: r.queryAnswer?.status ?? null, answer: r.answer })
      }
      return { prompts, seen }
    }).pipe(Effect.provide(layer(root)), Effect.provide(NodePosixServicesLive)))
    expect(out.prompts.some(p => p.includes(HSWM_QUERY_GROUNDING_CONTRACT))).toBe(true)
    const queried = out.seen.filter(r => r.operator === "query")
    expect(queried.length).toBeGreaterThan(0)
    expect(queried.every(r => r.status === "UNGROUNDED" && r.answer === null)).toBe(true)
    const bad = await Effect.runPromiseExit(Effect.gen(function* () {
      const runtime = yield* CanonicalAtomV2DurableRuntime
      yield* seedWorkspaceActivation(runtime, source(), { queryGrounding: true })
    }).pipe(Effect.provide(layer(older)), Effect.provide(NodePosixServicesLive)))
    expect(bad._tag).toBe("Failure")
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(older, { recursive: true, force: true }) }
}, 300000)

const graphEvidence = "# Part\n[g1]\nNODE c:hswm = HSWM\nNODE s:h = HyperGraph 단계\nNODE s:w = Weight 단계\nNODE f:1 = 그림 1\nNODE t:root = Agent Native\n" +
  "EDGE s:h PART_OF c:hswm\nEDGE s:w PART_OF c:hswm\nEDGE c:hswm PART_OF t:root\nEDGE f:1 ILLUSTRATES c:hswm\nEDGE f:1 ILLUSTRATES s:w\nEDGE s:h PART_OF c:hswm\n"

it("query language v4 follows written relations: direction, two steps, counts and option selection", () => {
  const v4 = (line: string, closed = {}, question?: string) => answerWorkspaceQuery(graphEvidence, line, closed, "v4", question === undefined ? {} : { groundingQuestion: question })
  const graph = workspaceGraph(graphEvidence)
  expect([graph.nodes.length, graph.edges.length, graph.relations]).toEqual([5, 5, ["PART_OF", "ILLUSTRATES"]]) // a repeated line is one relation
  expect(v4("REACH COUNT c:hswm IN PART_OF")).toMatchObject({ contract: HSWM_WORKSPACE_QUERY_V4_CONTRACT, status: "ANSWERED", count: 2, answer: "2" })
  expect([v4("REACH COUNT c:hswm IN ANY").answer, v4("REACH COUNT c:hswm OUT PART_OF").answer, v4("REACH COUNT f:1 OUT ANY").answer]).toEqual(["3", "1", "2"])
  // Two steps continue from the first result; the start node is never in the result (siblings of s:h).
  expect(unwrap(evaluateWorkspaceReachQuery(graphEvidence, { kind: "REACH", result: "COUNT", start: "s:h", steps: [{ direction: "OUT", relation: "PART_OF" }, { direction: "IN", relation: "PART_OF" }] })).nodes).toEqual(["s:w"])
  expect([v4("REACH COUNT s:h OUT PART_OF IN ANY").answer, v4("REACH COUNT t:root IN PART_OF IN PART_OF").answer, v4("REACH COUNT s:h OUT PART_OF OUT PART_OF").answer]).toEqual(["2", "2", "1"])
  expect(v4("REACH COUNT c:hswm IN PART_OF", { numericOptions: options })).toMatchObject({ status: "ANSWERED", answer: "TWO" })
  expect(v4("REACH COUNT t:root OUT ANY", { numericOptions: options })).toMatchObject({ status: "NO_OPTION", count: 0 })
  // SELECT answers the one declared option that names a reached node, by NODE name or by id.
  const terms = { optionTerms: { OPT_A: "그림 1", OPT_B: "Weight 단계", OPT_C: "t:root" } }
  expect([v4("REACH SELECT c:hswm IN ILLUSTRATES", terms).answer, v4("REACH SELECT c:hswm OUT PART_OF", terms).answer, v4("REACH SELECT s:h OUT PART_OF IN PART_OF", terms).answer]).toEqual(["OPT_A", "OPT_C", "OPT_B"])
  expect(v4("REACH SELECT c:hswm IN ANY", terms)).toMatchObject({ status: "NO_OPTION", detail: "Several options name a reached node" })
  expect([v4("REACH SELECT c:hswm IN PART_OF").status, v4("REACH COUNT c:hswm IN PART_OF", terms).status]).toEqual(["NO_OPTION", "NO_OPTION"])
  // Unknown node or relation is reported, never guessed; v3 lines stay valid and a v3 partition rejects REACH.
  expect([v4("REACH COUNT c:none IN PART_OF").detail, v4("REACH COUNT c:hswm IN SUPPORTS").detail]).toEqual(["Query start node is absent from the active evidence", "Query relation is absent from the active evidence"])
  expect([v4("REACH COUNT c:hswm IN PART_OF IN PART_OF IN PART_OF").status, v4("REACH COUNT c:hswm").status, v4("UNSUPPORTED").status]).toEqual(["INVALID_QUERY", "INVALID_QUERY", "UNSUPPORTED"])
  expect(v4("COUNT DISTINCT PREFIX hyper IN g1").answer).toBe("1")
  expect(answerWorkspaceQuery(graphEvidence, "REACH COUNT c:hswm IN PART_OF", {}, "v3").status).toBe("INVALID_QUERY")
  expect(HSWM_WORKSPACE_QUERY_V4_RULE).toContain(HSWM_WORKSPACE_QUERY_V4_CONTRACT)
  expect(HSWM_WORKSPACE_QUERY_V4_RULE).not.toContain(HSWM_WORKSPACE_QUERY_V3_CONTRACT)
  // Grounding: the question names the start node (id or name) and writes each relation.
  expect(v4("REACH COUNT c:hswm IN PART_OF", {}, "«HSWM»을 PART_OF 관계로 가리키는 노드는 몇 개인가?").status).toBe("ANSWERED")
  expect(v4("REACH COUNT s:w IN ILLUSTRATES", {}, "«HSWM»을 ILLUSTRATES 관계로 가리키는 노드는 몇 개인가?")).toMatchObject({ status: "UNGROUNDED", detail: "Query start node is not named in the question" })
  expect(v4("REACH COUNT c:hswm IN ILLUSTRATES", {}, "«HSWM»을 PART_OF 관계로 가리키는 노드는 몇 개인가?")).toMatchObject({ status: "UNGROUNDED", detail: "Query relation is not written in the question" })
  expect(v4("REACH COUNT c:hswm IN ANY", {}, "c:hswm 으로 들어오는 관계는 몇 개인가?").status).toBe("ANSWERED")
  const nested = graphEvidence + "NODE m:hswm = HSWM 우주 모델링 기법\nEDGE m:hswm PART_OF c:hswm\n"
  const onNested = (line: string, question: string) => answerWorkspaceQuery(nested, line, {}, "v4", { groundingQuestion: question }).status
  expect([onNested("REACH COUNT c:hswm IN PART_OF", "«HSWM 우주 모델링 기법»을 PART_OF 관계로 가리키는 노드는?"), onNested("REACH COUNT m:hswm OUT PART_OF", "«HSWM 우주 모델링 기법»이 PART_OF 관계로 가리키는 노드는?"),
    onNested("REACH COUNT c:hswm IN PART_OF", "«HSWM 우주 모델링 기법»과 «HSWM»을 PART_OF 관계로 가리키는 노드는?"), onNested("REACH COUNT c:hswm IN PART_OF", "xc:hswm 을 PART_OF 관계로 가리키는 노드는?")]).toEqual(["UNGROUNDED", "ANSWERED", "ANSWERED", "UNGROUNDED"])
  // Type-directed decoding: only written ids and relations, and the result sort that fits the declared options.
  const numeric = new RegExp(workspaceQueryPattern({ numericOptions: options }, workspaceQuerySegmentLabels(graphEvidence), "v4", graph))
  const term = new RegExp(workspaceQueryPattern(terms, workspaceQuerySegmentLabels(graphEvidence), "v4", graph))
  expect(["REACH COUNT c:hswm IN PART_OF", "REACH COUNT s:h OUT PART_OF IN ANY", "COUNT DISTINCT MIN_LENGTH 4 IN g1", "UNSUPPORTED"].every(l => numeric.test(l))).toBe(true)
  expect(["REACH SELECT c:hswm IN PART_OF", "REACH COUNT c:none IN PART_OF", "REACH COUNT c:hswm IN SUPPORTS", "REACH COUNT cXhswm IN PART_OF", "SELECT ABSENT"].some(l => numeric.test(l))).toBe(false)
  expect([term.test("REACH SELECT f:1 OUT ILLUSTRATES"), term.test("SELECT ABSENT IN g1"), term.test("REACH COUNT f:1 OUT ILLUSTRATES")]).toEqual([true, true, false])
  // A caller that declares a relational question removes the word-domain lines from decoding.
  const reachOnly = new RegExp(workspaceQueryPattern(terms, workspaceQuerySegmentLabels(graphEvidence), "v4", graph, "REACH"))
  expect([reachOnly.test("REACH SELECT f:1 OUT ILLUSTRATES"), reachOnly.test("UNSUPPORTED"), reachOnly.test("SELECT PRESENT"), reachOnly.test("SELECT ABSENT IN g1"), reachOnly.test("REACH COUNT f:1 OUT ANY")]).toEqual([true, true, false, false, false])
  expect(new RegExp(workspaceQueryPattern({ numericOptions: options }, [], "v4", graph, "REACH")).test("COUNT OCCURRENCE PREFIX tech")).toBe(false)
  expect(["REACH COUNT c:hswm IN PART_OF", "REACH SELECT x OUT ANY IN R_2", "SELECT PRESENT", "COUNT OCCURRENCE VOWEL_START"].every(l => new RegExp(HSWM_WORKSPACE_QUERY_V4_PATTERN).test(l))).toBe(true)
})

it("a partition seeded with query language v4 interprets REACH with grounding from its seeded rule", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-query-v4-"))
  const asked: string[] = []
  const program = Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    yield* seedWorkspaceActivation(runtime, source(graphEvidence), { operators: WORKSPACE_QUERY_OPERATORS, profile: "v3", queryLanguage: "v4", queryGrounding: true })
    const ask = (question: string, line: string) => executeWorkspaceActivation(runtime, source(graphEvidence), { question, intent: "EXPLAIN", mode: "TRAIN", numericOptions: options, cell: { base_url: "http://fixture", model: "fixture", max_tokens: 64 } }, {
      http: { postJson: (r: { body: Uint8Array }) => { const body = new TextDecoder().decode(r.body); asked.push(body.includes("hswm-workspace-query/v4") ? "v4" : "other"); return reply(body.includes("hswm-workspace-query/v4") ? line : "FOUR") } },
      admit: p => runtime.submit(p.candidate), evaluate: () => Effect.succeed({ reward: 0, observed: "fixture", source: "fixture", continue: true }) })
    const out = []
    for (let i = 0; i < 4; i++) out.push(yield* ask("«HSWM»을 PART_OF 관계로 가리키는 노드는 몇 개인가? ONE, TWO, THREE, FOUR 중 하나.", i % 2 === 0 ? "REACH COUNT c:hswm IN PART_OF" : "REACH COUNT c:hswm IN ILLUSTRATES"))
    return out
  })
  try {
    const out = await Effect.runPromise(program.pipe(Effect.provide(layer(root)), Effect.provide(NodePosixServicesLive)))
    expect(asked).toContain("v4")
    const queries = out.filter(r => r.operator === "query")
    expect(queries.length).toBeGreaterThan(0)
    for (const r of queries) expect(r.queryAnswer?.query && "start" in r.queryAnswer.query && r.queryAnswer.query.steps[0]?.relation === "PART_OF" ?
      [r.queryAnswer.status, r.answer] : [r.queryAnswer?.status, r.answer]).toEqual(r.queryAnswer?.status === "ANSWERED" ? ["ANSWERED", "TWO"] : ["UNGROUNDED", null])
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 60000)

it("a query-only partition always executes query, records outcomes, and tells the caller when to fall back", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-query-only-"))
  const program = Effect.gen(function* () {
    const runtime = yield* CanonicalAtomV2DurableRuntime
    yield* seedWorkspaceActivation(runtime, source(graphEvidence), { operators: WORKSPACE_QUERY_ONLY_OPERATORS, profile: "v3", queryLanguage: "v4", queryGrounding: true })
    const ask = (mode: "TRAIN" | "AUDIT", line: string) => executeWorkspaceActivation(runtime, source(graphEvidence), { question: "«HSWM»을 PART_OF 관계로 가리키는 노드는 몇 개인가? ONE, TWO, THREE, FOUR 중 하나.", intent: "EXPLAIN", mode, numericOptions: options, cell: { base_url: "http://fixture", model: "fixture", max_tokens: 64 } }, {
      http: { postJson: () => reply(line) }, admit: p => runtime.submit(p.candidate),
      evaluate: execution => Effect.succeed({ reward: Number(execution.trace?.prediction === "TWO"), observed: "fixture", source: "fixture", continue: true }) })
    const out = []
    for (const line of ["REACH COUNT c:hswm IN PART_OF", "REACH COUNT c:hswm OUT PART_OF", "REACH COUNT c:hswm IN ILLUSTRATES", "UNSUPPORTED"]) out.push(yield* ask("TRAIN", line))
    out.push(yield* ask("AUDIT", "REACH COUNT c:hswm IN PART_OF"))
    return { out, revision: (yield* runtime.snapshot).canonical.atoms.filter(a => a.key.atomUid === "policy:operators").length }
  })
  try {
    const { out, revision } = await Effect.runPromise(program.pipe(Effect.provide(layer(root)), Effect.provide(NodePosixServicesLive)))
    expect(out.map(r => r.operator)).toEqual(["query", "query", "query", "query", "query"])
    expect(out.map(r => [r.queryAnswer?.status, r.answer, workspaceQueryUnanswered(r)])).toEqual([["ANSWERED", "TWO", false], ["ANSWERED", "ONE", false], ["UNGROUNDED", null, true], ["UNSUPPORTED", null, true], ["ANSWERED", "TWO", false]])
    expect(out.map(r => r.assessment.reward)).toEqual([1, 0, 0, 0, 1])
    expect(revision).toBe(5) // four TRAIN outcomes after initialization; AUDIT writes nothing
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 120000)
