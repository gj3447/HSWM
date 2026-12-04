/** Closed count-query language for the workspace `query` operator: the model compiles, this interpreter evaluates. No I/O.
 *
 * Consumer evidence (non-native, gj3447/HOW_TO_AGENT_UNIVERSE E9-E12): asking a small model for the counting condition and
 * letting code evaluate it beat direct answering, while asking it to list elements failed. The model output is a query
 * (intension); the elements and the count (extension) come from the pinned evidence text. Unsupported or malformed queries are
 * reported, never guessed, so a caller can fall back to another operator (guard `if parsed then evaluate else fallback`). */
import { Either } from "effect"
import { contextError } from "./semantic-context-domain.js"

export const HSWM_COUNT_QUERY_CONTRACT = "hswm-count-query/v1" as const
/** Exact grammar of one query line; usable as a JSON-schema `pattern` by a transport that constrains decoding. */
export const HSWM_COUNT_QUERY_PATTERN =
  "^(UNSUPPORTED|COUNT (OCCURRENCE|DISTINCT) ((PREFIX|SUFFIX|CONTAINS) [A-Za-z]{1,24}|ALL_CAPS|MIN_LENGTH [1-9][0-9]?)( IN [A-Za-z0-9_-]{1,32})?)$"
export const HSWM_COUNT_QUERY_RULE = [
  `Operator ${HSWM_COUNT_QUERY_CONTRACT}: do not count and do not choose an answer option yourself.`,
  "Translate the question into ONE query line and return that line as the prediction:",
  "COUNT <OCCURRENCE|DISTINCT> <PREFIX x|SUFFIX x|CONTAINS x|ALL_CAPS|MIN_LENGTH n> [IN <segment label>].",
  "A word is a maximal run of two or more ASCII letters. OCCURRENCE counts every appearance; DISTINCT counts each word once, ignoring case.",
  "PREFIX/SUFFIX/CONTAINS compare letters ignoring case; ALL_CAPS means every letter is uppercase; MIN_LENGTH n means at least n letters.",
  "Add IN <label> only when the question names one labelled segment of the evidence (a line [label] or a heading label);",
  "copy that label exactly as written in the evidence, for example IN p08 for a segment that starts with the line [p08].",
  "If the condition cannot be written exactly in this language, return UNSUPPORTED. The interpreter evaluates the query on the evidence."
].join(" ")

/** v2 adds `SELECT ABSENT|PRESENT`: which declared option term is (not) literally written in the evidence segment.
 * Every v1 line is a valid v2 line. A partition seeded with the v2 rule names this contract in its prompt. */
export const HSWM_WORKSPACE_QUERY_CONTRACT = "hswm-workspace-query/v2" as const
export const HSWM_WORKSPACE_QUERY_PATTERN =
  "^(UNSUPPORTED|(COUNT (OCCURRENCE|DISTINCT) ((PREFIX|SUFFIX|CONTAINS) [A-Za-z]{1,24}|ALL_CAPS|MIN_LENGTH [1-9][0-9]?)|SELECT (ABSENT|PRESENT))( IN [A-Za-z0-9_-]{1,32})?)$"
export const HSWM_WORKSPACE_QUERY_RULE = [
  `Operator ${HSWM_WORKSPACE_QUERY_CONTRACT}: do not count, do not judge options and do not choose an answer yourself.`,
  "Translate the question into ONE query line and return that line as the prediction:",
  "COUNT <OCCURRENCE|DISTINCT> <PREFIX x|SUFFIX x|CONTAINS x|ALL_CAPS|MIN_LENGTH n> [IN <segment label>] for counting English words, or",
  "SELECT <ABSENT|PRESENT> [IN <segment label>] when the answer is the one option whose own term is not written (ABSENT) or is written (PRESENT) in the evidence.",
  "A word is a maximal run of two or more ASCII letters. OCCURRENCE counts every appearance; DISTINCT counts each word once, ignoring case.",
  "PREFIX/SUFFIX/CONTAINS compare letters ignoring case; ALL_CAPS means every letter is uppercase; MIN_LENGTH n means at least n letters.",
  "Add IN <label> only when the question names one labelled segment of the evidence (a line [label] or a heading label);",
  "copy that label exactly as written in the evidence, for example IN p08 for a segment that starts with the line [p08].",
  "If the question cannot be written exactly in this language, return UNSUPPORTED. The interpreter evaluates the query on the evidence."
].join(" ")

/** v3 widens the count predicates: EXACT_LENGTH n, VOWEL_START, MIN_OCCURRENCE n. Every v2 line is a valid v3 line.
 * Opt-in per partition at seed time (`queryLanguage: "v3"`); the seeded rule names this contract and fixes the interpreter. */
export const HSWM_WORKSPACE_QUERY_V3_CONTRACT = "hswm-workspace-query/v3" as const
const COUNT_V2 = "COUNT (OCCURRENCE|DISTINCT) ((PREFIX|SUFFIX|CONTAINS) [A-Za-z]{1,24}|ALL_CAPS|MIN_LENGTH [1-9][0-9]?)"
const COUNT_V3 = "COUNT (OCCURRENCE|DISTINCT) ((PREFIX|SUFFIX|CONTAINS) [A-Za-z]{1,24}|ALL_CAPS|VOWEL_START|(MIN_LENGTH|EXACT_LENGTH|MIN_OCCURRENCE) [1-9][0-9]?)"
export const HSWM_WORKSPACE_QUERY_V3_PATTERN = `^(UNSUPPORTED|(${COUNT_V3}|SELECT (ABSENT|PRESENT))( IN [A-Za-z0-9_-]{1,32})?)$`
export const HSWM_WORKSPACE_QUERY_V3_RULE = [
  `Operator ${HSWM_WORKSPACE_QUERY_V3_CONTRACT}: do not count, do not judge options and do not choose an answer yourself.`,
  "Translate the question into ONE query line and return that line as the prediction:",
  "COUNT <OCCURRENCE|DISTINCT> <PREFIX x|SUFFIX x|CONTAINS x|ALL_CAPS|VOWEL_START|MIN_LENGTH n|EXACT_LENGTH n|MIN_OCCURRENCE n> [IN <segment label>] for counting English words, or",
  "SELECT <ABSENT|PRESENT> [IN <segment label>] when the answer is the one option whose own term is not written (ABSENT) or is written (PRESENT) in the evidence.",
  "A word is a maximal run of two or more ASCII letters. OCCURRENCE counts every appearance; DISTINCT counts each word once, ignoring case.",
  "PREFIX/SUFFIX/CONTAINS compare letters ignoring case; ALL_CAPS means every letter is uppercase; VOWEL_START means the first letter is a, e, i, o or u;",
  "MIN_LENGTH n means at least n letters; EXACT_LENGTH n means exactly n letters;",
  "MIN_OCCURRENCE n means the word appears at least n times in the segment, ignoring case (words that appear twice or more = MIN_OCCURRENCE 2).",
  "Add IN <label> only when the question names one labelled segment of the evidence (a line [label] or a heading label);",
  "copy that label exactly as written in the evidence, for example IN p08 for a segment that starts with the line [p08].",
  "If the question cannot be written exactly in this language, return UNSUPPORTED. The interpreter evaluates the query on the evidence."
].join(" ")
/** v4 adds REACH: relational questions answered by following relations that the evidence writes as lines
 * `EDGE <from> <RELATION> <to>` (node names as `NODE <id> = <name>`). Every v3 line is a valid v4 line.
 * Consumer question (gj3447/HOW_TO_AGENT_UNIVERSE E22): does "the model writes the query, code computes the extension" hold for a
 * second, relational domain and not only for counting words. The model names the start node, the relations and their direction;
 * the interpreter follows the written relations. The start node itself is never part of the result. */
export const HSWM_WORKSPACE_QUERY_V4_CONTRACT = "hswm-workspace-query/v4" as const
const NODE_ID = "[A-Za-z0-9][A-Za-z0-9:._-]{0,63}", RELATION = "[A-Z][A-Z0-9_]{0,31}"
const reachGrammar = (result: string, node: string, relation: string) => `REACH ${result} ${node} (OUT|IN) (ANY|${relation})( (OUT|IN) (ANY|${relation}))?`
export const HSWM_WORKSPACE_QUERY_V4_PATTERN = `^(UNSUPPORTED|(${COUNT_V3}|SELECT (ABSENT|PRESENT))( IN [A-Za-z0-9_-]{1,32})?|${reachGrammar("(COUNT|SELECT)", NODE_ID, RELATION)})$`
export const HSWM_WORKSPACE_QUERY_V4_RULE = [
  HSWM_WORKSPACE_QUERY_V3_RULE.replace(HSWM_WORKSPACE_QUERY_V3_CONTRACT, HSWM_WORKSPACE_QUERY_V4_CONTRACT),
  "For a question about relations between nodes (evidence lines EDGE <from> <RELATION> <to>; names in lines NODE <id> = <name>) return instead:",
  "REACH <COUNT|SELECT> <start node id> <OUT|IN> <RELATION|ANY> [<OUT|IN> <RELATION|ANY>].",
  "The line EDGE a R b means that a points to b with relation R. OUT R follows relation R from the current nodes to the nodes they point to;",
  "IN R goes to the nodes that point to the current nodes with R; ANY stands for every relation. A second step continues from the result of the first.",
  "The start node is never part of the result. REACH COUNT answers how many nodes are reached; REACH SELECT answers the one declared option whose node is reached.",
  "Write the start node as its id copied exactly from a NODE or EDGE line, never as its name."
].join(" ")
export type WorkspaceQueryLanguage = "v2" | "v3" | "v4"
/** Opt-in interpreter option, stated in the seeded rule. Consumer evidence (E19): the model compiled the predicate, argument and
 * segment correctly in 41/41 queries and chose the wrong counting unit in 20. With declared numeric options the unit is checkable:
 * if the stated unit's count is not a listed option and the other unit's count is exactly one listed option, answer with that unit
 * and record the repair. A count that is a listed option under the stated unit is never changed. */
export const HSWM_COUNT_UNIT_REPAIR_CONTRACT = "hswm-count-unit-repair/v1" as const
export const HSWM_COUNT_UNIT_REPAIR_RULE = `Interpreter option ${HSWM_COUNT_UNIT_REPAIR_CONTRACT}: when the caller declared numeric answer options and the count under your OCCURRENCE/DISTINCT choice is not a listed option, the interpreter also evaluates the other choice and answers only if exactly one listed option matches; the change is recorded.`
/** Opt-in interpreter option, stated in the seeded rule. Consumer evidence (E19, E20): for a condition the language cannot express the
 * model never returned UNSUPPORTED; it forced a query whose argument was not in the question (`SUFFIX VOWEL`, `PREFIX ONE` from an answer
 * code) or whose condition holds for every word (`MIN_LENGTH 2`). Asking the same model whether query and question agree rejected 0 of 30
 * such queries (yes/no) or discarded 5-8 of 69 correct ones (forced choice), so the check is code: every literal of a count query must be
 * copied from the question, and a tautology of the word definition is not a condition. It does not detect a swapped direction
 * (at most/at least, ends/starts) whose literal is in the question. */
export const HSWM_QUERY_GROUNDING_CONTRACT = "hswm-query-grounding/v1" as const
export const HSWM_QUERY_GROUNDING_RULE = `Interpreter option ${HSWM_QUERY_GROUNDING_CONTRACT}: the letters after PREFIX/SUFFIX/CONTAINS must be a run of ASCII letters written in the question that is not an answer code, and the number after MIN_LENGTH/EXACT_LENGTH/MIN_OCCURRENCE must be written in the question as digits. A query with an argument that is not written in the question, or whose condition holds for every word (MIN_LENGTH 1 or 2, MIN_OCCURRENCE 1), is not answered.`
export const HSWM_QUERY_GROUNDING_REACH_RULE = "A REACH query is answered only when the question names its start node (by id or by NODE name) and writes each of its relations other than ANY."

export type WorkspaceReachQuery = {
  readonly kind: "REACH"
  readonly result: "COUNT" | "SELECT"
  readonly start: string
  readonly steps: ReadonlyArray<{ readonly direction: "OUT" | "IN"; readonly relation: string }>
}
export type WorkspaceSelectQuery = { readonly kind: "SELECT"; readonly polarity: "ABSENT" | "PRESENT"; readonly segment: string | null }
export type WorkspaceCountQuery = {
  readonly unit: "OCCURRENCE" | "DISTINCT"
  readonly kind: "PREFIX" | "SUFFIX" | "CONTAINS" | "ALL_CAPS" | "MIN_LENGTH" | "EXACT_LENGTH" | "VOWEL_START" | "MIN_OCCURRENCE"
  readonly value: string
  readonly minLength: number
  /** Numeric argument of EXACT_LENGTH and MIN_OCCURRENCE (v3); absent on v1/v2 queries. */
  readonly n?: number
  readonly segment: string | null
}
const invalid = (detail: string) => contextError("WORKSPACE_QUERY_INVALID", detail)
const WORD = /[A-Za-z]{2,}/g

/** Parse one v2 line (COUNT or SELECT). `UNSUPPORTED` is a successful parse with no query. */
export const parseWorkspaceQuery = (prediction: string, language: WorkspaceQueryLanguage = "v2") => Either.gen(function* () {
  const line = prediction.trim()
  if (!new RegExp(language === "v4" ? HSWM_WORKSPACE_QUERY_V4_PATTERN : language === "v3" ? HSWM_WORKSPACE_QUERY_V3_PATTERN : HSWM_WORKSPACE_QUERY_PATTERN).test(line))
    return yield* Either.left(invalid(`Prediction is not one hswm-workspace-query/${language} line`))
  if (line.startsWith("REACH ")) {
    const [, result, start, ...rest] = line.split(" ")
    const steps = [0, 2].filter(i => rest[i] !== undefined).map(i => ({ direction: rest[i] as "OUT" | "IN", relation: rest[i + 1] ?? "ANY" }))
    const query: WorkspaceReachQuery = { kind: "REACH", result: result as WorkspaceReachQuery["result"], start: start ?? "", steps }
    return query
  }
  if (line.startsWith("SELECT ")) {
    const [, polarity, inWord, segment] = line.split(" ")
    const query: WorkspaceSelectQuery = { kind: "SELECT", polarity: polarity as WorkspaceSelectQuery["polarity"], segment: inWord === "IN" ? segment ?? null : null }
    return query
  }
  return yield* (language === "v2" ? parseWorkspaceCountQuery(line) : Either.right(countQuery(line)))
})
/** Parse exactly one v1 count line. `UNSUPPORTED` is a successful parse with no query (the model declined). */
export const parseWorkspaceCountQuery = (prediction: string) => Either.gen(function* () {
  const line = prediction.trim()
  if (!new RegExp(HSWM_COUNT_QUERY_PATTERN).test(line)) return yield* Either.left(invalid("Prediction is not one hswm-count-query/v1 line"))
  return countQuery(line)
})
/** Fields of a line that already matched a count grammar. */
const countQuery = (line: string): WorkspaceCountQuery | null => {
  if (line === "UNSUPPORTED") return null
  const [, unit, kind, ...rest] = line.split(" ")
  const inAt = rest.indexOf("IN")
  const args = inAt < 0 ? rest : rest.slice(0, inAt)
  const segment = inAt < 0 ? null : rest[inAt + 1] ?? null
  const query: WorkspaceCountQuery = { unit: unit as WorkspaceCountQuery["unit"], kind: kind as WorkspaceCountQuery["kind"],
    value: kind === "PREFIX" || kind === "SUFFIX" || kind === "CONTAINS" ? args[0] ?? "" : "",
    minLength: kind === "MIN_LENGTH" ? Number(args[0]) : 0, segment,
    ...(kind === "EXACT_LENGTH" || kind === "MIN_OCCURRENCE" ? { n: Number(args[0]) } : {}) }
  return query
}

/** The labelled segment: from a line `[label]` or an ATX heading `label` to the next such marker. Absent label is an error. */
export const workspaceQuerySegment = (text: string, label: string | null) => Either.gen(function* () {
  if (label === null) return text
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const marker = (line: string) => /^\s*\[([^\]\n]+)\]\s*$/.exec(line)?.[1]?.trim() ?? /^ {0,3}#{1,6}[\t ]+([^\r\n]*)/.exec(line)?.[1]?.trim() ?? null
  const starts = lines.flatMap((line, i) => marker(line) === null ? [] : [i])
  const hits = starts.filter(i => marker(lines[i] ?? "") === label)
  if (hits.length !== 1) return yield* Either.left(invalid(hits.length === 0 ? "Query segment is absent from the active evidence" : "Query segment label is ambiguous"))
  const start = hits[0] ?? 0, end = starts.find(i => i > start) ?? lines.length
  return lines.slice(start + 1, end).join("")
})

const matches = (q: WorkspaceCountQuery, word: string, frequency: ReadonlyMap<string, number>) => {
  const w = word.toLowerCase(), v = q.value.toLowerCase()
  return q.kind === "PREFIX" ? w.startsWith(v) : q.kind === "SUFFIX" ? w.endsWith(v) : q.kind === "CONTAINS" ? w.includes(v) :
    q.kind === "ALL_CAPS" ? word === word.toUpperCase() : q.kind === "VOWEL_START" ? "aeiou".includes(w.charAt(0)) :
      q.kind === "EXACT_LENGTH" ? word.length === q.n : q.kind === "MIN_OCCURRENCE" ? (frequency.get(w) ?? 0) >= (q.n ?? Infinity) : word.length >= q.minLength
}
/** Extension: words of the (segment of the) evidence that satisfy the predicate, counted as a multiset or a set. */
export const evaluateWorkspaceCountQuery = (evidence: string, q: WorkspaceCountQuery) => Either.map(workspaceQuerySegment(evidence, q.segment), text => {
  const words = text.match(WORD) ?? [], frequency = new Map<string, number>()
  for (const word of words) frequency.set(word.toLowerCase(), (frequency.get(word.toLowerCase()) ?? 0) + 1)
  const hits = words.filter(word => matches(q, word, frequency))
  return { count: q.unit === "OCCURRENCE" ? hits.length : new Set(hits.map(w => w.toLowerCase())).size, matched: hits.length }
})

/** Relations and node names written in the evidence: lines `EDGE <from> <RELATION> <to>` and `NODE <id> = <name>`. A set of triples. */
export const workspaceGraph = (evidence: string) => {
  const names = new Map<string, string>(), edges = new Map<string, { readonly from: string; readonly relation: string; readonly to: string }>()
  for (const raw of evidence.split("\n")) {
    const line = raw.trim(), node = new RegExp(`^NODE (${NODE_ID}) = (.+)$`).exec(line), edge = new RegExp(`^EDGE (${NODE_ID}) (${RELATION}) (${NODE_ID})$`).exec(line)
    if (node) names.set(node[1] ?? "", (node[2] ?? "").trim())
    if (edge) edges.set(line, { from: edge[1] ?? "", relation: edge[2] ?? "", to: edge[3] ?? "" })
  }
  const list = [...edges.values()]
  return { names, edges: list, nodes: [...new Set([...names.keys(), ...list.flatMap(e => [e.from, e.to])])], relations: [...new Set(list.map(e => e.relation))] }
}
/** Extension of a REACH query: the nodes reached from the start node by its one or two steps, without the start node, sorted. */
export const evaluateWorkspaceReachQuery = (evidence: string, q: WorkspaceReachQuery) => Either.gen(function* () {
  const graph = workspaceGraph(evidence)
  if (!graph.nodes.includes(q.start)) return yield* Either.left(invalid("Query start node is absent from the active evidence"))
  if (q.steps.some(s => s.relation !== "ANY" && !graph.relations.includes(s.relation))) return yield* Either.left(invalid("Query relation is absent from the active evidence"))
  let frontier = new Set([q.start])
  for (const step of q.steps) frontier = new Set(graph.edges.filter(e => (step.relation === "ANY" || e.relation === step.relation) && frontier.has(step.direction === "OUT" ? e.from : e.to))
    .map(e => step.direction === "OUT" ? e.to : e.from))
  frontier.delete(q.start)
  return { nodes: [...frontier].sort(), names: graph.names }
})
/** hswm-query-grounding/v1 for REACH: the question must name the start node (id or NODE name) and write every relation other than ANY. */
export const workspaceReachQueryUngrounded = (query: WorkspaceReachQuery, question: string, evidence: string): string | null => {
  // A name counts only where no longer node name of the evidence is written over it ("HSWM" inside "HSWM 우주 모델링 기법" names the latter).
  const names = workspaceGraph(evidence).names, name = names.get(query.start) ?? ""
  const spans = (text: string) => { const at: number[] = []; for (let i = question.indexOf(text); text.length > 0 && i >= 0; i = question.indexOf(text, i + 1)) at.push(i); return at }
  const longer = [...new Set(names.values())].filter(other => other.length > name.length && other.includes(name)).flatMap(other => spans(other).map(i => [i, i + other.length] as const))
  const named = spans(name).some(i => !longer.some(([from, to]) => from <= i && i + name.length <= to))
  if (!named && !(question.match(/[A-Za-z0-9:._-]+/g) ?? ([] as string[])).includes(query.start)) return "Query start node is not named in the question"
  const tokens = new Set(question.match(/[A-Za-z][A-Za-z0-9_]*/g) ?? [])
  return query.steps.every(s => s.relation === "ANY" || tokens.has(s.relation)) ? null : "Query relation is not written in the question"
}

export type WorkspaceQueryAnswer = {
  readonly contract: typeof HSWM_COUNT_QUERY_CONTRACT | typeof HSWM_WORKSPACE_QUERY_CONTRACT | typeof HSWM_WORKSPACE_QUERY_V3_CONTRACT | typeof HSWM_WORKSPACE_QUERY_V4_CONTRACT
  readonly status: "ANSWERED" | "UNSUPPORTED" | "INVALID_QUERY" | "NO_OPTION" | "NOT_EXECUTED" | "UNGROUNDED"
  readonly query: WorkspaceCountQuery | WorkspaceSelectQuery | WorkspaceReachQuery | null
  readonly count: number | null
  readonly answer: string | null
  readonly detail: string | null
  /** Present only when hswm-count-unit-repair/v1 changed the counting unit: the unit used and the count under the stated unit. */
  readonly repair?: { readonly contract: typeof HSWM_COUNT_UNIT_REPAIR_CONTRACT; readonly unit: WorkspaceCountQuery["unit"]; readonly statedCount: number }
}
/** Guarded answer. `numericOptions` maps the caller's closed answer codes to numbers; without it the answer is the decimal count. */
export const answerWorkspaceCountQuery = (evidence: string, prediction: string | null,
  numericOptions?: Readonly<Record<string, number>>): WorkspaceQueryAnswer => {
  const base = { contract: HSWM_COUNT_QUERY_CONTRACT, query: null, count: null, answer: null, detail: null }
  if (prediction === null) return { ...base, status: "NOT_EXECUTED" }
  const parsed = parseWorkspaceCountQuery(prediction)
  if (Either.isLeft(parsed)) return { ...base, status: "INVALID_QUERY", detail: parsed.left.detail }
  if (parsed.right === null) return { ...base, status: "UNSUPPORTED" }
  return answerCount(evidence, parsed.right, numericOptions, base)
}
const answerCount = <B extends Pick<WorkspaceQueryAnswer, "contract" | "query" | "count" | "answer" | "detail">>(evidence: string, query: WorkspaceCountQuery,
  numericOptions: Readonly<Record<string, number>> | undefined, base: B, unitRepair = false): WorkspaceQueryAnswer => {
  const evaluated = evaluateWorkspaceCountQuery(evidence, query)
  if (Either.isLeft(evaluated)) return { ...base, status: "INVALID_QUERY", query, detail: evaluated.left.detail }
  const count = evaluated.right.count
  if (!numericOptions) return { ...base, status: "ANSWERED", query, count, answer: String(count) }
  const codes = Object.entries(numericOptions).filter(([, n]) => n === count).map(([code]) => code)
  if (codes.length === 1) return { ...base, status: "ANSWERED", query, count, answer: codes[0] ?? null }
  if (unitRepair && codes.length === 0) {
    const unit = query.unit === "OCCURRENCE" ? "DISTINCT" : "OCCURRENCE"
    const other = evaluateWorkspaceCountQuery(evidence, { ...query, unit })
    const repaired = Either.isRight(other) ? Object.entries(numericOptions).filter(([, n]) => n === other.right.count).map(([code]) => code) : []
    if (Either.isRight(other) && repaired.length === 1) return { ...base, status: "ANSWERED", query, count: other.right.count, answer: repaired[0] ?? null,
      detail: "Counting unit repaired by the declared options", repair: { contract: HSWM_COUNT_UNIT_REPAIR_CONTRACT, unit, statedCount: count } }
  }
  return { ...base, status: "NO_OPTION", query, count, detail: codes.length === 0 ? "Count is not among the options" : "Count maps to several options" }
}

/** Caller-declared closed answer structure. Codes come from the caller, never from the model. */
export type WorkspaceClosedOptions = {
  readonly numericOptions?: Readonly<Record<string, number>>
  readonly optionTerms?: Readonly<Record<string, string>>
}
const collapse = (text: string) => text.replace(/\s+/g, " ")
/** Literal presence: the exact term, or the term with whitespace runs collapsed, occurs in the segment. */
export const workspaceTermWritten = (segment: string, term: string) => term.length > 0 && (segment.includes(term) || collapse(segment).includes(collapse(term).trim()))

/** hswm-query-grounding/v1: null when the count query is grounded in the question, else the reason. Declared answer codes are not question text. */
export const workspaceCountQueryUngrounded = (query: WorkspaceCountQuery, question: string, closed: WorkspaceClosedOptions = {}): string | null => {
  const codes = new Set([...Object.keys(closed.numericOptions ?? {}), ...Object.keys(closed.optionTerms ?? {})])
  if (query.kind === "PREFIX" || query.kind === "SUFFIX" || query.kind === "CONTAINS") {
    const runs = new Set((question.match(/[A-Za-z]+/g) ?? []).filter(run => !codes.has(run)).map(run => run.toLowerCase()))
    return runs.has(query.value.toLowerCase()) ? null : "Query letters are not written in the question"
  }
  if (query.kind === "ALL_CAPS" || query.kind === "VOWEL_START") return null
  const n = query.kind === "MIN_LENGTH" ? query.minLength : query.n ?? NaN
  if (query.kind === "MIN_LENGTH" ? n <= 2 : query.kind === "MIN_OCCURRENCE" && n <= 1) return "Query condition holds for every word"
  return (question.match(/[0-9]+/g) ?? []).some(run => Number(run) === n) ? null : "Query number is not written in the question"
}

/** v2 guarded answer. With any closed option set declared, an answer must be one declared code; otherwise nothing is answered. */
export const answerWorkspaceQuery = (evidence: string, prediction: string | null, closed: WorkspaceClosedOptions = {},
  language: WorkspaceQueryLanguage = "v2", options: { readonly unitRepair?: boolean; readonly groundingQuestion?: string } = {}): WorkspaceQueryAnswer => {
  const base = { contract: language === "v4" ? HSWM_WORKSPACE_QUERY_V4_CONTRACT : language === "v3" ? HSWM_WORKSPACE_QUERY_V3_CONTRACT : HSWM_WORKSPACE_QUERY_CONTRACT, query: null, count: null, answer: null, detail: null }
  if (prediction === null) return { ...base, status: "NOT_EXECUTED" }
  const parsed = parseWorkspaceQuery(prediction, language)
  if (Either.isLeft(parsed)) return { ...base, status: "INVALID_QUERY", detail: parsed.left.detail }
  const query = parsed.right
  if (query === null) return { ...base, status: "UNSUPPORTED" }
  if ("unit" in query) {
    if (!closed.numericOptions && closed.optionTerms) return { ...base, status: "NO_OPTION", query, detail: "Count asked but the declared options are terms" }
    const ungrounded = options.groundingQuestion === undefined ? null : workspaceCountQueryUngrounded(query, options.groundingQuestion, closed)
    if (ungrounded !== null) return { ...base, status: "UNGROUNDED", query, detail: ungrounded }
    return answerCount(evidence, query, closed.numericOptions, base, options.unitRepair === true)
  }
  if (query.kind === "REACH") {
    if (query.result === "COUNT" && !closed.numericOptions && closed.optionTerms) return { ...base, status: "NO_OPTION", query, detail: "Count asked but the declared options are terms" }
    if (query.result === "SELECT" && !closed.optionTerms) return { ...base, status: "NO_OPTION", query, detail: "SELECT needs declared option terms" }
    const ungrounded = options.groundingQuestion === undefined ? null : workspaceReachQueryUngrounded(query, options.groundingQuestion, evidence)
    if (ungrounded !== null) return { ...base, status: "UNGROUNDED", query, detail: ungrounded }
    const reached = evaluateWorkspaceReachQuery(evidence, query)
    if (Either.isLeft(reached)) return { ...base, status: "INVALID_QUERY", query, detail: reached.left.detail }
    const { nodes, names } = reached.right
    // An option term names a node by its id or by its NODE name; a term that names no reached node is not selected.
    const hits = query.result === "COUNT" ? Object.entries(closed.numericOptions ?? {}).filter(([, n]) => n === nodes.length).map(([code]) => code) :
      Object.entries(closed.optionTerms ?? {}).filter(([, term]) => nodes.some(id => id === term.trim() || names.get(id) === term.trim())).map(([code]) => code)
    if (query.result === "COUNT" && !closed.numericOptions) return { ...base, status: "ANSWERED", query, count: nodes.length, answer: String(nodes.length) }
    return hits.length === 1 ? { ...base, status: "ANSWERED", query, count: nodes.length, answer: hits[0] ?? null } :
      { ...base, status: "NO_OPTION", query, count: nodes.length, detail: query.result === "COUNT" ? (hits.length === 0 ? "Count is not among the options" : "Count maps to several options") :
        hits.length === 0 ? "No option names a reached node" : "Several options name a reached node" }
  }
  if (!closed.optionTerms) return { ...base, status: "NO_OPTION", query, detail: "SELECT needs declared option terms" }
  const segment = workspaceQuerySegment(evidence, query.segment)
  if (Either.isLeft(segment)) return { ...base, status: "INVALID_QUERY", query, detail: segment.left.detail }
  const hits = Object.entries(closed.optionTerms).filter(([, term]) => workspaceTermWritten(segment.right, term) === (query.polarity === "PRESENT")).map(([code]) => code)
  return hits.length === 1 ? { ...base, status: "ANSWERED", query, count: 1, answer: hits[0] ?? null } :
    { ...base, status: "NO_OPTION", query, count: hits.length, detail: hits.length === 0 ? "No option satisfies the selection" : "Several options satisfy the selection" }
}

const SEGMENT = "( IN [A-Za-z0-9_-]{1,32})?"
/** Labels a query may name: markers of the active evidence whose segment has text, in document order. A finite caller-known set. */
export const workspaceQuerySegmentLabels = (evidence: string): ReadonlyArray<string> => {
  const found = [...evidence.matchAll(/^(?:\s*\[([^\]\n]+)\]\s*| {0,3}#{1,6}[\t ]+([^\r\n]*))$/gm)].map(m => (m[1] ?? m[2] ?? "").trim())
  return [...new Set(found)].filter(label => /^[A-Za-z0-9_-]{1,32}$/.test(label) &&
    Either.match(workspaceQuerySegment(evidence, label), { onLeft: () => false, onRight: text => text.trim().length > 0 }))
}
/** Type-directed decoding: the caller-declared answer structure restricts the grammar a transport may decode.
 * Numeric codes admit only COUNT, term codes only SELECT; both or neither admit the whole v2 language. UNSUPPORTED stays available.
 * With 1..64 known segment labels, `IN` may name only those labels (omitting `IN` stays legal: the whole evidence).
 * `language` must be the partition's seeded query language. In v4, with the evidence graph's vocabulary (`workspaceGraph`), REACH may
 * name only node ids and relations that the evidence writes; numeric codes admit REACH COUNT, term codes REACH SELECT.
 * `sorts: "REACH"` (v4 only) is a caller declaration that the question is about relations: the word-count and SELECT ABSENT|PRESENT lines
 * are not decodable. Consumer evidence (E22): with the whole v4 language decodable, a 4B model wrote SELECT PRESENT for every relational
 * option question and word counts for many relational counts. */
export const workspaceQueryPattern = (closed: WorkspaceClosedOptions = {}, labels: ReadonlyArray<string> = [], language: WorkspaceQueryLanguage = "v2",
  graph?: { readonly nodes: ReadonlyArray<string>; readonly relations: ReadonlyArray<string> }, sorts: "ALL" | "REACH" = "ALL") => {
  const typed = labels.length >= 1 && labels.length <= 64 && labels.every(l => /^[A-Za-z0-9_-]{1,32}$/.test(l))
  const segment = typed ? `( IN (${labels.join("|")}))?` : SEGMENT
  const count = language === "v2" ? COUNT_V2 : COUNT_V3
  if (language === "v4") {
    const known = graph !== undefined && graph.nodes.length >= 1 && graph.nodes.length <= 256 && graph.relations.length >= 1 && graph.relations.length <= 32 &&
      graph.nodes.every(n => new RegExp(`^${NODE_ID}$`).test(n)) && graph.relations.every(r => new RegExp(`^${RELATION}$`).test(r))
    const node = known ? `(${graph.nodes.map(n => n.replace(/\./g, "\\.")).join("|")})` : NODE_ID, relation = known ? `(${graph.relations.join("|")})` : RELATION
    const numeric = closed.numericOptions && !closed.optionTerms, terms = closed.optionTerms && !closed.numericOptions
    const words = numeric ? `${count}${segment}` : terms ? `SELECT (ABSENT|PRESENT)${segment}` : `(${count}|SELECT (ABSENT|PRESENT))${segment}`
    return `^(UNSUPPORTED|${sorts === "REACH" ? "" : words + "|"}${reachGrammar(numeric ? "COUNT" : terms ? "SELECT" : "(COUNT|SELECT)", node, relation)})$`
  }
  return closed.numericOptions && !closed.optionTerms ? `^(UNSUPPORTED|${count}${segment})$` :
    closed.optionTerms && !closed.numericOptions ? `^(UNSUPPORTED|SELECT (ABSENT|PRESENT)${segment})$` :
      typed ? `^(UNSUPPORTED|(${count}|SELECT (ABSENT|PRESENT))${segment})$` : language === "v3" ? HSWM_WORKSPACE_QUERY_V3_PATTERN : HSWM_WORKSPACE_QUERY_PATTERN
}
