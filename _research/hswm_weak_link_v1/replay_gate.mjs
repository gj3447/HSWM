#!/usr/bin/env node
/**
 * Acceptance replays A2 and A3 of the weak-link graph (no model call, no write outside stdout).
 *
 * A2 (remedy R2): recompute every recorded gate decision with semanticChanged taken from the
 *     HSWM Boolean-rule module (src/hswm/effect-runtime/src/boolean-rule-domain.ts) instead of
 *     string inequality, using the study's own decideContinualGate (HSWM_LIKENESS dist, read only)
 *     on the recorded comparisons. Pass: only seed-17 round-2 of the assisted study changes,
 *     to RETAIN_PARENT with NO_SEMANTIC_CHANGE; every other decision is identical.
 * A3 (remedy R3): the comparisons the module marks as algebraically determined (same Boolean
 *     function on that task) must be exactly the recorded comparisons whose before/after
 *     predictions did not differ, and their model calls are counted.
 *
 * Runs on Node >= 23 (TypeScript type stripping) from the repository root:
 *   node _research/hswm_weak_link_v1/replay_gate.mjs
 */
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { join, resolve, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const hswm = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const likeness = resolve(hswm, "../HSWM_LIKENESS")
const base = join(likeness, ".local")
const STUDIES = ["continuous-learning-2026-10-15/experiment", "continuous-learning-2026-10-15/assisted-experiment", "continuous-learning-2026-10-18/experiment"]
const sha = data => createHash("sha256").update(data).digest("hex")

const rules = await import(pathToFileURL(join(hswm, "src/hswm/effect-runtime/src/boolean-rule-domain.ts")).href)
const { decideContinualGate } = await import(pathToFileURL(join(likeness, "dist/continuous-learning.js")).href)

const rounds = []
for (const study of STUDIES) {
  const root = join(base, study)
  const protocolBytes = readFileSync(join(root, "protocol.json"))
  const protocol = JSON.parse(protocolBytes)
  for (const seed of readdirSync(root).filter(n => n.startsWith("seed-")).sort()) {
    for (const file of readdirSync(join(root, seed)).filter(n => /^round-\d+\.json$/.test(n)).sort()) {
      const bytes = readFileSync(join(root, seed, file))
      const r = JSON.parse(bytes)
      const row = { study, round: `${seed}/${file.replace(".json", "")}`, recordSha256: sha(bytes), protocolSha256: sha(protocolBytes),
                    recordedDecision: r.gate.decision, recordedReasons: r.gate.reasons }
      if (!r.candidate) { rounds.push({ ...row, status: "NO_CANDIDATE" }); continue }
      const parent = r.parent.semantic.semanticText, candidate = r.candidate.semantic.semanticText
      const perTask = Object.fromEntries(protocol.tasks.map(t => [t, rules.semanticChange(parent, candidate, t)]))
      const algebraChanged = Object.values(perTask).some(c => c.changed)
      const bases = [...new Set(Object.values(perTask).map(c => c.basis))]
      const comparisons = r.evidence.map(e => ({ task: e.task, before: e.before.assessment, after: e.after.assessment }))
      const replayed = decideContinualGate(protocol, r.task, comparisons, algebraChanged)
      const determined = r.evidence.map(e => ({
        task: e.task, determined: !perTask[e.task].changed,
        recordedPredictionDiff: e.before.assessment.rows.filter((x, i) => x.prediction !== e.after.assessment.rows[i].prediction).length,
        modelCalls: ["before", "after"].reduce((n, arm) => n + Math.ceil(e[arm].assessment.rows.length / 8), 0) }))
      rounds.push({ ...row, status: "REPLAYED", stringChanged: parent !== candidate, algebraChanged, bases,
                    replayedDecision: replayed.decision, replayedReasons: replayed.reasons,
                    decisionChanged: replayed.decision !== r.gate.decision || JSON.stringify(replayed.reasons) !== JSON.stringify(r.gate.reasons),
                    comparisons: determined })
    }
  }
}
const replayed = rounds.filter(r => r.status === "REPLAYED")
const changed = replayed.filter(r => r.decisionChanged)
const comps = replayed.flatMap(r => r.comparisons)
const a2 = changed.length === 1 && changed[0].study.endsWith("assisted-experiment") && changed[0].round === "seed-17/round-2"
  && changed[0].replayedDecision === "RETAIN_PARENT" && changed[0].replayedReasons.includes("NO_SEMANTIC_CHANGE")
  && replayed.every(r => r.bases.length === 1 && r.bases[0] === "BOOLEAN_FUNCTION")
const a3 = comps.every(c => c.determined === (c.recordedPredictionDiff === 0) || !c.determined)
  && comps.filter(c => c.determined).every(c => c.recordedPredictionDiff === 0)
const skipped = comps.filter(c => c.determined).reduce((n, c) => n + c.modelCalls, 0)
console.log(JSON.stringify({
  schema: "hswm-weak-link-gate-replay/v1",
  inputs: { booleanRuleModuleSha256: sha(readFileSync(join(hswm, "src/hswm/effect-runtime/src/boolean-rule-domain.ts"))),
            gateModuleSha256: sha(readFileSync(join(likeness, "dist/continuous-learning.js"))) },
  totals: { rounds: rounds.length, replayed: replayed.length, decisionsChanged: changed.length,
            comparisons: comps.length, determinedComparisons: comps.filter(c => c.determined).length,
            determinedWithRecordedDiff: comps.filter(c => c.determined && c.recordedPredictionDiff > 0).length,
            undeterminedWithZeroDiff: comps.filter(c => !c.determined && c.recordedPredictionDiff === 0).length,
            gateModelCalls: comps.reduce((n, c) => n + c.modelCalls, 0), skippableModelCalls: skipped },
  acceptance: { A2: a2 ? "PASSED" : "FAILED", A3: a3 && skipped === 12 ? "PASSED" : "FAILED" },
  rounds }, null, 2))
