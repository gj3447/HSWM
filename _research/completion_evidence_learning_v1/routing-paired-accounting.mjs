/** Descriptive accounting over the complete paired cohort and its metered ledger. */
const arms = ["independent", "shared"]
const operators = ["direct", "reasoned"]
const acceptedStatuses = new Set(["COMPLETE", "WITHHELD", "INVALID_OUTPUT", "DEPENDENCY_INVALID"])
const modes = new Set([
  "independent:ANALYZE_direct", "independent:JUDGE_direct", "independent:ANALYZE_reasoned", "independent:JUDGE_reasoned",
  "shared:ANALYZE_shared", "shared:JUDGE_direct", "shared:JUDGE_reasoned"
])
const require = (ok, detail) => { if (!ok) throw new Error(detail) }
const emptyArm = () => ({ analysisTokens: 0, judgmentTokens: 0, analysisResponses: 0, judgmentResponses: 0,
  dependencySkippedJudgments: 0, invalidRecordedJudgments: 0, jointlyGrounded: 0 })
const emptyGroup = () => ({ cases: 0, independent: emptyArm(), shared: emptyArm() })
const admissible = verdict => verdict.status === "COMPLETE" && verdict.certificateValid

function indexLedger(ledger, count) {
  require(ledger?.complete === true && ledger.unresolved === null && ledger.budgetProblem === null &&
    Array.isArray(ledger.attempts) && Array.isArray(ledger.skipped) &&
    ledger.attempts.length === ledger.observedResponses, "Accounting requires a complete, metered comparison ledger")
  const indexed = new Map()
  for (const [kind, entries] of [["OBSERVED", ledger.attempts], ["SKIPPED", ledger.skipped]]) {
    for (const record of entries) {
      require(Number.isSafeInteger(record.number) && record.number > 0 && record.number <= count &&
        !indexed.has(record.number), "Duplicate or out-of-scope comparison stage")
      indexed.set(record.number, { kind, record })
    }
  }
  require(indexed.size === count, "Accounting requires every registered attempt or dependency skip")
  return indexed
}

function checkVerdicts(row) {
  const found = new Map()
  require(Array.isArray(row.verdicts) && row.verdicts.length === 4, "Missing paired judgments")
  for (const verdict of row.verdicts) {
    const key = `${verdict.arm}:${verdict.operator}`
    require(arms.includes(verdict.arm) && operators.includes(verdict.operator) && !found.has(key) &&
      acceptedStatuses.has(verdict.status) && typeof verdict.grounded === "boolean" && typeof verdict.certificateValid === "boolean" &&
      (verdict.status !== "DEPENDENCY_INVALID" || !verdict.certificateValid) &&
      (!verdict.grounded || admissible(verdict)), "Invalid, duplicate or ungrounded judgment claim")
    found.set(key, verdict)
  }
  return found
}

function accountCase(row, first, stages, indexed) {
  const verdicts = checkVerdicts(row)
  const totals = Object.fromEntries(arms.map(arm => [arm, emptyArm()]))
  const seen = new Set()
  for (const [index, stage] of stages.entries()) {
    const number = first + index + 1
    const mode = `${stage.phase}_${stage.operator}`, key = `${stage.arm}:${mode}`
    const { kind, record } = indexed.get(number)
    require(stage.caseId === row.caseId && modes.has(key) && !seen.has(key) &&
      record.caseId === row.caseId && record.arm === stage.arm && record.mode === mode,
    "Ledger stage identity differs from the registered pair")
    seen.add(key)
    const arm = totals[stage.arm]
    if (kind === "SKIPPED") {
      const operator = stage.arm === "shared" ? "shared" : stage.operator
      const dependency = indexed.get(record.skippedAfter)
      require(stage.phase === "JUDGE" && verdicts.get(`${stage.arm}:${stage.operator}`).status === "DEPENDENCY_INVALID" &&
        dependency?.kind === "OBSERVED" && record.skippedAfter < number &&
        dependency.record.caseId === row.caseId && dependency.record.arm === stage.arm &&
        dependency.record.mode === `ANALYZE_${operator}` && record.trigger === dependency.record.responseSha256,
      "A dependency skip does not match its observed analysis and failed verdict")
      arm.dependencySkippedJudgments++
    } else {
      const tokens = record.usage?.tokens
      require(record.usage?.status === "REPORTED" && Number.isSafeInteger(tokens) && tokens > 0,
        "An observed comparison request lacks measured token usage")
      if (stage.phase === "ANALYZE") {
        arm.analysisTokens += tokens
        arm.analysisResponses++
      } else {
        const verdict = verdicts.get(`${stage.arm}:${stage.operator}`)
        require(verdict.status !== "DEPENDENCY_INVALID", "A recorded judgment cannot be classified as skipped")
        arm.judgmentTokens += tokens
        arm.judgmentResponses++
        arm.invalidRecordedJudgments += Number(!admissible(verdict))
      }
    }
  }
  for (const arm of arms) {
    totals[arm].jointlyGrounded = Number(operators.every(operator => verdicts.get(`${arm}:${operator}`).grounded))
  }
  const skipped = arms.some(arm => totals[arm].dependencySkippedJudgments > 0)
  const invalid = arms.some(arm => totals[arm].invalidRecordedJudgments > 0)
  return { totals, category: skipped ? "dependencySkipped" : invalid ? "recordedInvalid" : "allJudgmentsValid" }
}

function add(group, totals) {
  group.cases++
  for (const arm of arms) {
    for (const field of Object.keys(group[arm])) group[arm][field] += totals[arm][field]
  }
}

function summarize(group) {
  const totals = Object.fromEntries(arms.map(arm => [arm, { ...group[arm], totalTokens: group[arm].analysisTokens + group[arm].judgmentTokens }]))
  const { independent, shared } = totals
  const tokenReduction = independent.totalTokens - shared.totalTokens
  return { cases: group.cases, ...totals, tokenReduction,
    relativeTokenReduction: independent.totalTokens === 0 ? null : tokenReduction / independent.totalTokens,
    jointGroundedDifference: group.cases === 0 ? null : (shared.jointlyGrounded - independent.jointlyGrounded) / group.cases }
}

export function accountPairedRoutingCosts(plan, rows, ledger) {
  require(rows.length > 0 && rows.length === plan.cases.length && plan.schedule.length === rows.length * 7 &&
    new Set(rows.map(row => row.caseId)).size === rows.length, "Expected one complete pair per registered case")
  const indexed = indexLedger(ledger, plan.schedule.length)
  const overall = emptyGroup()
  const groups = { allJudgmentsValid: emptyGroup(), recordedInvalid: emptyGroup(), dependencySkipped: emptyGroup() }
  for (const [index, row] of rows.entries()) {
    require(row.caseId === plan.cases[index].id, "Pair order differs from the sealed cohort")
    const first = index * 7
    const { totals, category } = accountCase(row, first, plan.schedule.slice(first, first + 7), indexed)
    add(groups[category], totals)
    add(overall, totals)
  }
  const whole = summarize(overall)
  require(whole.independent.totalTokens + whole.shared.totalTokens === ledger.observedTokens,
    "Paired token totals differ from the settled ledger")
  return { overall: whole, cohorts: Object.fromEntries(Object.entries(groups).map(([key, value]) => [key, summarize(value)])),
    interpretation: "REALIZED_FINITE_COHORT_ACCOUNTING_NO_IMPUTED_OR_COUNTERFACTUAL_TOKENS" }
}
