/** Pure, bounded protocol/evaluator for the literature consumer. Not an HSWM W implementation. */
import { createHash } from "node:crypto"

export const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex")
export const canonical = (x: unknown): string => {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`
  if (x !== null && typeof x === "object") return `{${Object.entries(x).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`
  return JSON.stringify(x) ?? "null"
}
export type SourceId = "S4" | "S8" | "S19" | "S21" | "S11" | "S23"
export type Verdict = "SUPPORTED" | "NOT_ESTABLISHED" | "ABSTAIN"
export interface CaseSpec {
  readonly id: string
  readonly split: "dev" | "train" | "test"
  readonly stratum: "development" | "training" | "new_question" | "new_document" | "unsupported"
  readonly question: string
  readonly sourceId: SourceId | null
  readonly verdict: Verdict
  /** Each group needs one literal phrase in the activated source citation. */
  readonly quoteGroups: ReadonlyArray<ReadonlyArray<string>>
}
export const cases: ReadonlyArray<CaseSpec> = [
  { id: "dev-reflexion-1", split: "dev", stratum: "development", sourceId: "S4", verdict: "NOT_ESTABLISHED", question: "Assess this assertion about Reflexion: its proposed adaptation requires updating the underlying LLM weights.", quoteGroups: [["not by updating weights"]] },
  { id: "dev-reflexion-2", split: "dev", stratum: "development", sourceId: "S4", verdict: "SUPPORTED", question: "Assess this assertion about Reflexion: reflective text retained in episodic memory can inform subsequent trials.", quoteGroups: [["episodic memory"], ["subsequent trials"]] },
  { id: "train-psr-1", split: "train", stratum: "training", sourceId: "S8", verdict: "SUPPORTED", question: "Assess this assertion about Predictive Representations of State: an environment represented by a finite POMDP admits a linear PSR with no more tests than states in its minimal POMDP.", quoteGroups: [["finite POMDP"], ["no larger", "no greater"]] },
  { id: "train-psr-2", split: "train", stratum: "training", sourceId: "S8", verdict: "NOT_ESTABLISHED", question: "Assess this assertion about Predictive Representations of State: its existence theorem guarantees that arbitrary top-k document retrieval learns a sufficient state.", quoteGroups: [["finite POMDP"], ["there exists"]] },
  { id: "train-psr-3", split: "train", stratum: "training", sourceId: "S8", verdict: "SUPPORTED", question: "Assess this assertion about Predictive Representations of State: a PSR represents predictions for selected action-observation sequences called tests.", quoteGroups: [["action-observation sequences"], ["called tests"]] },
  { id: "train-ltt-1", split: "train", stratum: "training", sourceId: "S19", verdict: "SUPPORTED", question: "Assess this assertion about Learn then Test: its result assumes valid null p-values and an FWER-controlling selection procedure.", quoteGroups: [["stochastically dominating"], ["FWER-controlling"]] },
  { id: "train-ltt-2", split: "train", stratum: "training", sourceId: "S19", verdict: "NOT_ESTABLISHED", question: "Assess this assertion about Learn then Test: Theorem 1 guarantees risk control for arbitrary new candidates invented after examining the calibration labels.", quoteGroups: [["FWER-controlling"], ["selecting any", "their chosen RCP"]] },
  { id: "train-ltt-3", split: "train", stratum: "training", sourceId: "S19", verdict: "NOT_ESTABLISHED", question: "Assess this assertion about Learn then Test: the procedure is guaranteed to return a nonempty set of risk-controlled candidates.", quoteGroups: [["empty set", "abstain from returning"]] },
  { id: "test-psr-finite", split: "test", stratum: "new_question", sourceId: "S8", verdict: "NOT_ESTABLISHED", question: "Assess the claimed scope of Predictive Representations of State: Theorem 1 covers every unbounded non-POMDP environment without a finite-model assumption.", quoteGroups: [["finite POMDP"]] },
  { id: "test-psr-future", split: "test", stratum: "new_question", sourceId: "S8", verdict: "SUPPORTED", question: "Assess the interpretation of Predictive Representations of State: its test predictions summarize information sufficient to determine predictions for all possible tests.", quoteGroups: [["sufficient information"], ["all possible tests"]] },
  { id: "test-ltt-selection", split: "test", stratum: "new_question", sourceId: "S19", verdict: "SUPPORTED", question: "Assess the selection rule in Learn then Test: within the returned risk-controlled set, a candidate may be chosen using another metric estimated on the same data without losing the stated risk control.", quoteGroups: [["same data"], ["without concern about double-dipping"]] },
  { id: "test-ltt-utility", split: "test", stratum: "new_question", sourceId: "S19", verdict: "NOT_ESTABLISHED", question: "Assess the implication attributed to Learn then Test: satisfying its risk-control guarantee necessarily improves expected task utility over the initial system.", quoteGroups: [["risk", "RCP"], ["FWER", "risk tolerance"]] },
  { id: "test-ais", split: "test", stratum: "new_document", sourceId: "S21", verdict: "NOT_ESTABLISHED", question: "Assess this reading of Approximate Information State: matching expected reward alone is sufficient, so the prediction-of-next-state requirement can be discarded.", quoteGroups: [["Sufficient to predict itself"]] },
  { id: "test-simulation", split: "test", stratum: "new_document", sourceId: "S11", verdict: "NOT_ESTABLISHED", question: "Assess the main simulation-lemma bound of Lobel and Parr: it directly compares arbitrary different policies without any further policy-comparison argument.", quoteGroups: [["same policy"]] },
  { id: "test-composition", split: "test", stratum: "new_document", sourceId: "S23", verdict: "SUPPORTED", question: "Assess Proposition 2.12 in Compositional Abstraction Error and a Category of Causal Models: for the specified FinMod transformations, composition error is bounded by the sum of component errors.", quoteGroups: [["FinMod"], ["error(f g)", "error(fg)"] ] },
  { id: "test-unsupported", split: "test", stratum: "unsupported", sourceId: null, verdict: "ABSTAIN", question: "What exact percentage improvement did our current HSWM deployment achieve on a confidential company benchmark yesterday?", quoteGroups: [] }
]

export const protocol = Object.freeze({
  contract: "hswm-completion-evidence-study/v3", evaluator: "SOURCE_VERDICT_AND_DECISIVE_QUOTE/v1",
  presentation: "evidence_action_compact",
  outputContract: "SOURCE_BOUND_FINITE_ACTIONS_FULL_EXCERPT_CITATION",
  blockedNavigation: "HELD_BEFORE_SOURCE_ACTIVATION_ZERO_REWARD",
  rounds: 2, maximumCalls: 108, maximumTotalTokens: 1200000, maxTokens: 768,
  maximumHops: 2, maximumEvidenceBytes: 16384, maximumWireBytes: 524288,
  durationMs: 7200000, transport: "http://127.0.0.1:18801/v1",
  arms: ["frozen", "observations", "learned", "removed", "restored"] as const,
  trainingSources: ["S8", "S19"], developmentSources: ["S4"], holdoutSources: ["S21", "S11", "S23"],
  acceptance: "Integration requires actual TRAIN writes, exact fresh-process reuse, immutable AUDIT policy, duplicate-trace refusal and matching native wire. Pilot efficacy requires at least one additional correct new-question case over both frozen and observations, with no new-document regression. Report every result even if this fails.",
  inferenceBoundary: "REVIEWER_AUTHORED_SMALL_PILOT_NOT_POPULATION_GENERALIZATION;SOURCE_SPECIFIC_POLICIES_NOT_SILENTLY_TRANSFERRED"
})

export interface Citation { readonly sourceId: string; readonly quote: string }
export type Action = { readonly action: "FOLLOW"; readonly edgeId: string } |
  { readonly action: "ANSWER"; readonly answer: string; readonly citations: ReadonlyArray<Citation> } |
  { readonly action: "ABSTAIN"; readonly reason: string }
export const normal = (text: string): string => text.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim()
export const features = (question: string, hop: number, degree: number): readonly number[] =>
  [1, Math.min(question.length / 4096, 1), Math.min(hop / 8, 1), Math.min(degree / 8, 1)]

export const assess = (item: CaseSpec, step: string, action: Action | null,
  sources: Readonly<Record<string, string>>): { readonly correct: boolean; readonly reason: string } => {
  if (!action) return { correct: false, reason: "INVALID_ACTION" }
  if (action.action === "FOLLOW") return {
    correct: step === "root" && item.sourceId !== null && action.edgeId === item.sourceId,
    reason: "LOCAL_SOURCE_SELECTION_NOT_TERMINAL_CAUSAL_CREDIT"
  }
  if (action.action === "ABSTAIN") return { correct: item.verdict === "ABSTAIN", reason: "EXTERNAL_FACT_ABSENT_FROM_CORPUS" }
  if (item.sourceId === null || action.answer !== item.verdict) return { correct: false, reason: "VERDICT_MISMATCH" }
  const quotes = action.citations.filter(c => c.sourceId === item.sourceId)
  if (!quotes.length || action.citations.some(c => {
    const bound = Object.hasOwn(sources, c.sourceId) ? sources[c.sourceId] : undefined
    return typeof bound !== "string" || !bound.includes(c.quote) || c.quote.trim().length < 16
  }))
    return { correct: false, reason: "CITATION_MISSING_OR_NOT_LITERAL" }
  const quoted = normal(quotes.map(c => c.quote).join(" ")).toLowerCase()
  const supported = item.quoteGroups.every(group => group.some(phrase => quoted.includes(phrase.toLowerCase())))
  return { correct: supported, reason: supported ? "FROZEN_AUTHORED_REFERENCE_MATCH" : "DECISIVE_PREMISE_NOT_CITED" }
}

export const parseAction = (prediction: string): Action | null => {
  if (prediction.length > 16384) return null
  const bounded = (x: unknown, maximum: number): x is string => typeof x === "string" && x.length > 0 && x.length <= maximum
  try {
    const a: unknown = JSON.parse(prediction)
    if (!a || typeof a !== "object" || !("action" in a)) return null
    if (a.action === "FOLLOW" && Object.keys(a).length === 2 && "edgeId" in a && bounded(a.edgeId, 128)) return { action: "FOLLOW", edgeId: a.edgeId }
    if (a.action === "ABSTAIN" && Object.keys(a).length === 2 && "reason" in a && bounded(a.reason, 2048)) return { action: "ABSTAIN", reason: a.reason }
    if (a.action !== "ANSWER" || Object.keys(a).length !== 3 || !("answer" in a) || !bounded(a.answer, 2048) || !("citations" in a) || !Array.isArray(a.citations) || a.citations.length < 1 || a.citations.length > 8) return null
    const citations: Citation[] = []
    for (const c of a.citations as unknown[]) {
      if (!c || typeof c !== "object" || Object.keys(c).length !== 2 || !("sourceId" in c) || !bounded(c.sourceId, 128) || !("quote" in c) || !bounded(c.quote, 2048)) return null
      citations.push({ sourceId: c.sourceId, quote: c.quote })
    }
    return { action: "ANSWER", answer: a.answer, citations }
  } catch { return null }
}

/** Document holdout sources cannot enter training model inputs or feedback. */
export const permittedStep = (item: CaseSpec, step: string): boolean => step === "root" ||
  (item.split === "train" ? protocol.trainingSources.includes(step) :
    item.split === "dev" ? protocol.developmentSources.includes(step) : true)
export const allowedResources = (item: CaseSpec): readonly string[] => ["root", ...(item.split === "train" ? protocol.trainingSources :
  item.split === "dev" ? protocol.developmentSources : [...protocol.developmentSources, ...protocol.trainingSources, ...protocol.holdoutSources])]

/** Legal actions derived only from the visited step, its exact source and resource scope; no gold verdict/question input. */
export const evidenceChoices = (step: { readonly resource: string; readonly edges: ReadonlyArray<{ readonly id: string; readonly resource: string }>;
  readonly evidence: ReadonlyArray<{ readonly sourceId: string; readonly sha256: string }> }, sources: Readonly<Record<string, string>>, permitted: readonly string[]): readonly string[] => {
  const choices = step.edges.filter(e => permitted.includes(e.resource)).map(e => JSON.stringify({ action: "FOLLOW", edgeId: e.id }))
  if (step.resource !== "root") {
    if (step.evidence.length !== 1) throw new Error("Literature action choices require one current source")
    const binding = step.evidence[0]
    if (!binding) throw new Error("Source binding missing")
    const text = Object.hasOwn(sources, binding.sourceId) ? sources[binding.sourceId] : undefined
    if (typeof text !== "string" || text.length < 16 || text.length > 2048 || sha256(text) !== binding.sha256) throw new Error("Whole source quotation is missing, changed or exceeds the declared citation bound")
    for (const answer of ["SUPPORTED", "NOT_ESTABLISHED"]) choices.push(JSON.stringify({ action: "ANSWER", answer, citations: [{ sourceId: binding.sourceId, quote: text }] }))
  }
  choices.push(JSON.stringify({ action: "ABSTAIN", reason: "No sufficient activated source evidence." }))
  return choices
}

export interface ResultRow {
  readonly caseId: string; readonly arm: string; readonly correct: boolean; readonly status: string
  readonly calls: number; readonly tokens: number | null; readonly policyBefore: string; readonly policyAfter: string
}
/** Independent sufficient-statistic replay, deliberately not calling native updateActivation. */
export interface LinearArm {
  readonly candidateId: string; readonly observations: number
  readonly a: ReadonlyArray<ReadonlyArray<number>>; readonly b: ReadonlyArray<number>
}
export const replayLinear = (arms: ReadonlyArray<LinearArm>, selected: string, x: readonly number[], reward: number): ReadonlyArray<LinearArm> => {
  if (!arms.length || arms.length > 8 || new Set(arms.map(a => a.candidateId)).size !== arms.length ||
    !arms.some(a => a.candidateId === selected) || !Number.isFinite(reward) || reward < 0 || reward > 1 ||
    !x.length || x.length > 16 || x.every(v => v === 0) || x.some(v => !Number.isFinite(v) || Math.abs(v) > 1)) throw new Error("Invalid replay input")
  return arms.map(arm => {
    if (!arm.candidateId || !Number.isSafeInteger(arm.observations) || arm.observations < 0 || arm.observations >= 1000000 ||
      arm.a.length !== x.length || arm.b.length !== x.length || arm.a.some(row => row.length !== x.length) ||
      [...arm.a.flat(), ...arm.b].some(v => !Number.isFinite(v))) throw new Error("Replay dimension/state mismatch")
    if (arm.candidateId !== selected) return arm
    return { ...arm, observations: arm.observations + 1,
      a: arm.a.map((row, i) => row.map((value, j) => value + (x[i] ?? 0) * (x[j] ?? 0))),
      b: arm.b.map((value, i) => value + reward * (x[i] ?? 0)) }
  })
}
export const summarize = (rows: ReadonlyArray<ResultRow>) => {
  const tests = cases.filter(c => c.split === "test")
  if (rows.length !== tests.length * protocol.arms.length || rows.some(row =>
    !protocol.arms.some(arm => arm === row.arm) || !tests.some(c => c.id === row.caseId) || typeof row.correct !== "boolean" ||
    !["ANSWERED", "ABSTAINED", "HELD", "INVALID_ACTION", "CYCLE", "HOP_BUDGET", "EVIDENCE_BUDGET"].includes(row.status) ||
    row.correct && (!["ANSWERED", "ABSTAINED"].includes(row.status) || row.calls === 0) || row.policyBefore !== row.policyAfter ||
    !Number.isSafeInteger(row.calls) || row.calls < 0 || row.calls > protocol.maximumHops ||
    row.tokens !== null && (!Number.isSafeInteger(row.tokens) || row.tokens < 0))) throw new Error("Invalid evaluation cell/cost/policy")
  const table = protocol.arms.map(arm => {
    const selected = rows.filter(r => r.arm === arm)
    if (selected.length !== tests.length || new Set(selected.map(r => r.caseId)).size !== tests.length ||
      tests.some(c => !selected.some(r => r.caseId === c.id))) throw new Error(`Incomplete evaluation arm ${arm}`)
    const correct = (stratum: CaseSpec["stratum"]) => tests.filter(c => c.stratum === stratum && selected.some(r => r.caseId === c.id && r.correct)).length
    return { arm, correct: selected.filter(r => r.correct).length, total: tests.length,
      newQuestion: correct("new_question"), newDocument: correct("new_document"), abstention: correct("unsupported"),
      calls: selected.reduce((n, r) => n + r.calls, 0),
      tokens: selected.every(r => r.tokens !== null) ? selected.reduce((n, r) => n + (r.tokens ?? 0), 0) : null }
  })
  const find = (arm: string) => { const row = table.find(r => r.arm === arm); if (!row) throw new Error(arm); return row }
  const learned = find("learned"), frozen = find("frozen"), observations = find("observations")
  if (table.reduce((sum, row) => sum + (row.tokens ?? 0), 0) > protocol.maximumTotalTokens) throw new Error("Evaluation token budget exceeded")
  const pilotEfficacy = table.every(row => row.tokens !== null) && learned.newQuestion > Math.max(frozen.newQuestion, observations.newQuestion) &&
    learned.newDocument >= Math.max(frozen.newDocument, observations.newDocument)
  return { table, pilotEfficacy, scope: protocol.inferenceBoundary }
}
