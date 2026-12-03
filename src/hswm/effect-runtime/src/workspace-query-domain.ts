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

export type WorkspaceSelectQuery = { readonly kind: "SELECT"; readonly polarity: "ABSENT" | "PRESENT"; readonly segment: string | null }
export type WorkspaceCountQuery = {
  readonly unit: "OCCURRENCE" | "DISTINCT"
  readonly kind: "PREFIX" | "SUFFIX" | "CONTAINS" | "ALL_CAPS" | "MIN_LENGTH"
  readonly value: string
  readonly minLength: number
  readonly segment: string | null
}
const invalid = (detail: string) => contextError("WORKSPACE_QUERY_INVALID", detail)
const WORD = /[A-Za-z]{2,}/g

/** Parse one v2 line (COUNT or SELECT). `UNSUPPORTED` is a successful parse with no query. */
export const parseWorkspaceQuery = (prediction: string) => Either.gen(function* () {
  const line = prediction.trim()
  if (!new RegExp(HSWM_WORKSPACE_QUERY_PATTERN).test(line)) return yield* Either.left(invalid("Prediction is not one hswm-workspace-query/v2 line"))
  if (line.startsWith("SELECT ")) {
    const [, polarity, inWord, segment] = line.split(" ")
    const query: WorkspaceSelectQuery = { kind: "SELECT", polarity: polarity as WorkspaceSelectQuery["polarity"], segment: inWord === "IN" ? segment ?? null : null }
    return query
  }
  return yield* parseWorkspaceCountQuery(line)
})
/** Parse exactly one v1 count line. `UNSUPPORTED` is a successful parse with no query (the model declined). */
export const parseWorkspaceCountQuery = (prediction: string) => Either.gen(function* () {
  const line = prediction.trim()
  if (!new RegExp(HSWM_COUNT_QUERY_PATTERN).test(line)) return yield* Either.left(invalid("Prediction is not one hswm-count-query/v1 line"))
  if (line === "UNSUPPORTED") return null
  const [, unit, kind, ...rest] = line.split(" ")
  const inAt = rest.indexOf("IN")
  const args = inAt < 0 ? rest : rest.slice(0, inAt)
  const segment = inAt < 0 ? null : rest[inAt + 1] ?? null
  const query: WorkspaceCountQuery = { unit: unit as WorkspaceCountQuery["unit"], kind: kind as WorkspaceCountQuery["kind"],
    value: kind === "PREFIX" || kind === "SUFFIX" || kind === "CONTAINS" ? args[0] ?? "" : "",
    minLength: kind === "MIN_LENGTH" ? Number(args[0]) : 0, segment }
  return query
})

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

const matches = (q: WorkspaceCountQuery, word: string) => {
  const w = word.toLowerCase(), v = q.value.toLowerCase()
  return q.kind === "PREFIX" ? w.startsWith(v) : q.kind === "SUFFIX" ? w.endsWith(v) : q.kind === "CONTAINS" ? w.includes(v) :
    q.kind === "ALL_CAPS" ? word === word.toUpperCase() : word.length >= q.minLength
}
/** Extension: words of the (segment of the) evidence that satisfy the predicate, counted as a multiset or a set. */
export const evaluateWorkspaceCountQuery = (evidence: string, q: WorkspaceCountQuery) => Either.map(workspaceQuerySegment(evidence, q.segment), text => {
  const hits = (text.match(WORD) ?? []).filter(word => matches(q, word))
  return { count: q.unit === "OCCURRENCE" ? hits.length : new Set(hits.map(w => w.toLowerCase())).size, matched: hits.length }
})

export type WorkspaceQueryAnswer = {
  readonly contract: typeof HSWM_COUNT_QUERY_CONTRACT | typeof HSWM_WORKSPACE_QUERY_CONTRACT
  readonly status: "ANSWERED" | "UNSUPPORTED" | "INVALID_QUERY" | "NO_OPTION" | "NOT_EXECUTED"
  readonly query: WorkspaceCountQuery | WorkspaceSelectQuery | null
  readonly count: number | null
  readonly answer: string | null
  readonly detail: string | null
}
/** Guarded answer. `numericOptions` maps the caller's closed answer codes to numbers; without it the answer is the decimal count. */
export const answerWorkspaceCountQuery = (evidence: string, prediction: string | null,
  numericOptions?: Readonly<Record<string, number>>): WorkspaceQueryAnswer => {
  const base = { contract: HSWM_COUNT_QUERY_CONTRACT, query: null, count: null, answer: null, detail: null }
  if (prediction === null) return { ...base, status: "NOT_EXECUTED" }
  const parsed = parseWorkspaceCountQuery(prediction)
  if (Either.isLeft(parsed)) return { ...base, status: "INVALID_QUERY", detail: parsed.left.detail }
  if (parsed.right === null) return { ...base, status: "UNSUPPORTED" }
  const evaluated = evaluateWorkspaceCountQuery(evidence, parsed.right)
  if (Either.isLeft(evaluated)) return { ...base, status: "INVALID_QUERY", query: parsed.right, detail: evaluated.left.detail }
  const count = evaluated.right.count
  if (!numericOptions) return { ...base, status: "ANSWERED", query: parsed.right, count, answer: String(count) }
  const codes = Object.entries(numericOptions).filter(([, n]) => n === count).map(([code]) => code)
  return codes.length === 1 ? { ...base, status: "ANSWERED", query: parsed.right, count, answer: codes[0] ?? null } :
    { ...base, status: "NO_OPTION", query: parsed.right, count, detail: codes.length === 0 ? "Count is not among the options" : "Count maps to several options" }
}

/** Caller-declared closed answer structure. Codes come from the caller, never from the model. */
export type WorkspaceClosedOptions = {
  readonly numericOptions?: Readonly<Record<string, number>>
  readonly optionTerms?: Readonly<Record<string, string>>
}
const collapse = (text: string) => text.replace(/\s+/g, " ")
/** Literal presence: the exact term, or the term with whitespace runs collapsed, occurs in the segment. */
export const workspaceTermWritten = (segment: string, term: string) => term.length > 0 && (segment.includes(term) || collapse(segment).includes(collapse(term).trim()))

/** v2 guarded answer. With any closed option set declared, an answer must be one declared code; otherwise nothing is answered. */
export const answerWorkspaceQuery = (evidence: string, prediction: string | null, closed: WorkspaceClosedOptions = {}): WorkspaceQueryAnswer => {
  const base = { contract: HSWM_WORKSPACE_QUERY_CONTRACT, query: null, count: null, answer: null, detail: null }
  if (prediction === null) return { ...base, status: "NOT_EXECUTED" }
  const parsed = parseWorkspaceQuery(prediction)
  if (Either.isLeft(parsed)) return { ...base, status: "INVALID_QUERY", detail: parsed.left.detail }
  const query = parsed.right
  if (query === null) return { ...base, status: "UNSUPPORTED" }
  if ("unit" in query) {
    if (!closed.numericOptions && closed.optionTerms) return { ...base, status: "NO_OPTION", query, detail: "Count asked but the declared options are terms" }
    return { ...answerWorkspaceCountQuery(evidence, prediction, closed.numericOptions), contract: HSWM_WORKSPACE_QUERY_CONTRACT }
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
 * With 1..64 known segment labels, `IN` may name only those labels (omitting `IN` stays legal: the whole evidence). */
export const workspaceQueryPattern = (closed: WorkspaceClosedOptions = {}, labels: ReadonlyArray<string> = []) => {
  const typed = labels.length >= 1 && labels.length <= 64 && labels.every(l => /^[A-Za-z0-9_-]{1,32}$/.test(l))
  const segment = typed ? `( IN (${labels.join("|")}))?` : SEGMENT
  const count = `COUNT (OCCURRENCE|DISTINCT) ((PREFIX|SUFFIX|CONTAINS) [A-Za-z]{1,24}|ALL_CAPS|MIN_LENGTH [1-9][0-9]?)`
  return closed.numericOptions && !closed.optionTerms ? `^(UNSUPPORTED|${count}${segment})$` :
    closed.optionTerms && !closed.numericOptions ? `^(UNSUPPORTED|SELECT (ABSENT|PRESENT)${segment})$` :
      typed ? `^(UNSUPPORTED|(${count}|SELECT (ABSENT|PRESENT))${segment})$` : HSWM_WORKSPACE_QUERY_PATTERN
}
