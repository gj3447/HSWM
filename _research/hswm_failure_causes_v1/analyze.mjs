#!/usr/bin/env node
/**
 * Offline causal analysis of the failed weak-link acceptances (A1, A5, A6). No model call, read only.
 *   node _research/hswm_failure_causes_v1/analyze.mjs > _research/hswm_failure_causes_v1/analysis.result.v1.json
 *
 * A1  (a) criterion: is CONTROL's rule the round-1 accepted rule (so GATED-CONTROL can only see round 2)?
 *     (b) intervention on the composition step: replace the LLM-written round-2 rule by a program composed
 *         in code from the stored rule and the rule-search candidate for the round's controller; replay the
 *         recorded gate cases and the audit with deterministic execution.
 *     (c) the fair contrast the registration missed: final state against the state before learning.
 * A6  which Boolean function best explains each format's LLM predictions (all functions of at most three
 *     literals over the six inputs), and per-position accuracy inside the 8-case chunks.
 * A5  read the recorded generalization result and count failures whose proposed rule is strictly simpler than
 *     the target while consistent with all training and gate cases (identifiability limit).
 */
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join, resolve, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const hswm = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const likeness = resolve(hswm, "../HSWM_LIKENESS")
const sha = data => createHash("sha256").update(data).digest("hex")
const domain = await import(pathToFileURL(join(hswm, "src/hswm/effect-runtime/src/boolean-rule-domain.ts")).href)
const { followupProtocol } = await import(pathToFileURL(join(likeness, "dist/continuous-learning-v2.js")).href)
const { decideContinualGate } = await import(pathToFileURL(join(likeness, "dist/continuous-learning.js")).href)
const protocol = followupProtocol()
const A1 = join(hswm, ".hswm-local/deterministic-continual-20261203"), A6 = join(hswm, ".hswm-local/rule-format-20261203/summary.json")
const VARS = ["power", "locked", "pressed", "manualRelease", "blueLamp", "inspectionTag"]
const parse = (text, controller) => { const r = domain.parseStoredRule(text, controller); if (r._tag !== "Right") throw new Error("unparsed " + text); return r.right }
const value = (rule, input) => domain.evaluateBooleanRule(rule, input).right
const score = (text, cases) => cases.filter(c => value(parse(text, c.task), c.input) === c.expected).length
const assess = (text, cases) => { const rows = cases.map(c => ({ uid: c.uid, expected: c.expected, prediction: value(parse(text, c.task), c.input) })).map(r => ({ ...r, correct: r.prediction === r.expected }))
  const correct = rows.filter(r => r.correct).length; return { denominator: rows.length, correct, accuracy: correct / rows.length, invalid: 0, rows } }
const split = (task, name) => protocol.cases.filter(c => c.task === task && c.split === name)
const program = (byController, fallback) => JSON.stringify({ schema: "hswm-controller-program/v1", default: fallback,
  rules: Object.entries(byController).map(([controller, expression]) => ({ controller, expression })) })
const expressionOf = text => /\bwhen\s+(.+?)\.?$/s.exec(text.trim())?.[1] ?? text

const a1 = []
for (const seed of [41, 53]) {
  const round = n => JSON.parse(readFileSync(join(A1, `seed-${seed}`, `round-${n}.json`)))
  const r1 = round(1), r2 = round(2)
  const tool = n => { const wire = join(A1, `seed-${seed}`, "wire"); return null }
  const learn = n => JSON.parse(JSON.parse(readFileSync(join(A1, `seed-${seed}`, "wire", n), "utf8")).request.messages[0].content).toolEvidence
  const t1 = learn("call-001.request.json"), t2 = learn("call-005.request.json")
  const initial = r1.parent.semantic.semanticText, gated = r2.effectiveState.semantic.semanticText, control = r2.control.semantic.semanticText
  const audit = protocol.tasks.flatMap(t => split(t, "audit"))
  // Intervention: compose per controller in code, from the stored rule and the tool's unique candidate.
  const composed1 = program({ [t1.controller]: t1.candidates[0].expression }, expressionOf(initial))
  const composed2 = program({ [t1.controller]: t1.candidates[0].expression, [t2.controller]: t2.candidates[0].expression }, expressionOf(initial))
  const gateCases = task => split(task, "gate")
  const comparisons = protocol.tasks.map(task => ({ task, before: assess(composed1, gateCases(task)), after: assess(composed2, gateCases(task)) }))
  const change = domain.semanticChange(composed1, composed2, t2.controller).changed
  const gate = decideContinualGate(protocol, protocol.tasks[1], comparisons, change)
  a1.push({ seed,
    criterion: { controlRuleEqualsRound1Accepted: control === r1.effectiveState.semantic.semanticText, round2Decision: r2.gate.decision, round2Reasons: r2.gate.reasons },
    toolCandidates: [t1, t2].map(t => ({ controller: t.controller, expression: t.candidates[0].expression, status: t.status })),
    llmWritten: { round1: r1.candidate.semantic.semanticText, round2: r2.candidate.semantic.semanticText,
      round2MentionsController: /controller/i.test(r2.candidate.semantic.semanticText),
      round2EqualsToolCandidateGlobally: domain.sameBooleanFunction(parse(r2.candidate.semantic.semanticText), parse(t2.candidates[0].expression)).right },
    recordedAudit: { initial: score(initial, audit), gated: score(gated, audit), control: score(control, audit), ungated: score(r2.candidate.semantic.semanticText, audit) },
    intervention: { composedProgram: composed2, gate: gate.decision, reasons: gate.reasons,
      gateEvidence: comparisons.map(c => ({ task: c.task, before: c.before.correct, after: c.after.correct, of: c.before.denominator })),
      audit: { perTask: Object.fromEntries(protocol.tasks.map(t => [t, score(composed2, split(t, "audit"))])), total: score(composed2, audit) } },
    fairContrast: { finalMinusInitial: score(gated, audit) - score(initial, audit) } })
}

// A6: best-explaining functions over all rules of at most three literals.
const literals = VARS.flatMap(v => [`${v}`, `NOT ${v}`])
const forms = new Set()
for (const a of literals) { forms.add(a); for (const b of literals) { if (a >= b) continue; forms.add(`${a} AND ${b}`); forms.add(`${a} OR ${b}`)
  for (const c of literals) { if (c === a || c === b) continue; for (const [o1, o2] of [["AND", "OR"], ["OR", "AND"], ["AND", "AND"], ["OR", "OR"]]) forms.add(`${c} ${o1} (${a} ${o2} ${b})`) } } }
const a6raw = JSON.parse(readFileSync(A6))
const audit6 = protocol.cases.filter(c => c.split === "audit")
const truth = parse("manualRelease OR (power AND NOT locked)")
const a6 = a6raw.results.map(r => {
  const preds = r.predictions
  let best = []
  for (const f of forms) {
    const rule = parse(f), agree = audit6.filter((c, i) => preds[i] !== null && value(rule, c.input) === preds[i]).length
    if (!best.length || agree > best[0].agree) best = [{ f, agree }]; else if (agree === best[0].agree && best.length < 5) best.push({ f, agree })
  }
  const byPosition = Array.from({ length: 8 }, (_, k) => audit6.filter((c, i) => i % 8 === k && preds[i] === value(truth, c.input)).length)
  const errors = audit6.map((c, i) => ({ c, p: preds[i] })).filter(x => x.p !== value(truth, x.c.input))
  const errorInputs = { falseOpen: errors.filter(e => e.p === true).length, falseClosed: errors.filter(e => e.p === false).length,
    lockedTrueAmongErrors: errors.filter(e => e.c.input.locked).length, manualReleaseTrueAmongErrors: errors.filter(e => e.c.input.manualRelease).length }
  return { seed: r.seed, format: r.format, fidelity: r.fidelity, bestExplainingRules: best, fidelityByChunkPosition: byPosition, errorInputs }
})

// A5: identifiability of the wrong out-of-class proposals.
const a5raw = JSON.parse(readFileSync(join(hswm, "_research/hswm_weak_link_v1/rule-search-generalization.result.v1.json")))
const a5 = { keys: Object.keys(a5raw), totals: a5raw.totals ?? a5raw.summary ?? null }

console.log(JSON.stringify({ schema: "hswm-failure-causes-analysis/v1", modelCalls: 0,
  inputs: { a1SummarySha256: sha(readFileSync(join(A1, "summary.json"))), a6SummarySha256: sha(readFileSync(A6)),
            a5ResultSha256: sha(readFileSync(join(hswm, "_research/hswm_weak_link_v1/rule-search-generalization.result.v1.json"))),
            booleanDomainSha256: sha(readFileSync(join(hswm, "src/hswm/effect-runtime/src/boolean-rule-domain.ts"))) },
  A1: a1, A6: a6, A5: a5 }, null, 2))
