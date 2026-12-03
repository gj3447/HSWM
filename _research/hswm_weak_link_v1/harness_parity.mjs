#!/usr/bin/env node
/**
 * Step K2 of the weak-link unblock plan (no model call, read only, writes only stdout).
 *
 * The continual harness now decides semanticChanged with its own dependency-free port
 * (HSWM_LIKENESS tools/continuous-learning/semantic-change.mjs). This checks, on every recorded
 * parent/candidate rule pair of the three studies and every protocol controller, that the port and
 * HSWM src/hswm/effect-runtime/src/boolean-rule-domain.ts return the same {changed, basis}; and that
 * replaying the recorded gates with the port changes exactly the decisions A2 found
 * (gate-replay.result.v1.json). Also runs the port on the legacy 2026-10-11 run that the patched
 * verifier still accepts. Node >= 23, from the repository root:
 *   node _research/hswm_weak_link_v1/harness_parity.mjs
 */
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { join, resolve, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const hswm = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const likeness = resolve(hswm, "../HSWM_LIKENESS")
const STUDIES = ["continuous-learning-2026-10-15/experiment", "continuous-learning-2026-10-15/assisted-experiment", "continuous-learning-2026-10-18/experiment"]
const sha = data => createHash("sha256").update(data).digest("hex")
const MODULE = "src/hswm/effect-runtime/src/boolean-rule-domain.ts", PORT = "tools/continuous-learning/semantic-change.mjs"
const domain = await import(pathToFileURL(join(hswm, MODULE)).href)
const port = await import(pathToFileURL(join(likeness, PORT)).href)
const { decideContinualGate } = await import(pathToFileURL(join(likeness, "dist/continuous-learning.js")).href)
const a2 = JSON.parse(readFileSync(join(hswm, "_research/hswm_weak_link_v1/gate-replay.result.v1.json")))

const pairs = [], decisions = []
for (const study of STUDIES) {
  const root = join(likeness, ".local", study), protocol = JSON.parse(readFileSync(join(root, "protocol.json")))
  for (const seed of readdirSync(root).filter(n => n.startsWith("seed-")).sort())
    for (const file of readdirSync(join(root, seed)).filter(n => /^round-\d+\.json$/.test(n)).sort()) {
      const r = JSON.parse(readFileSync(join(root, seed, file)))
      if (!r.candidate) continue
      const parent = r.parent.semantic.semanticText, candidate = r.candidate.semantic.semanticText
      for (const task of protocol.tasks) {
        const a = domain.semanticChange(parent, candidate, task), b = port.semanticChange(parent, candidate, task)
        pairs.push({ study, round: `${seed}/${file.replace(".json", "")}`, task, module: a, port: b, same: a.changed === b.changed && a.basis === b.basis })
      }
      const across = port.semanticChangeAcrossTasks(parent, candidate, protocol.tasks)
      const comparisons = r.evidence.map(e => ({ task: e.task, before: e.before.assessment, after: e.after.assessment }))
      const replayed = decideContinualGate(protocol, r.task, comparisons, across.changed)
      decisions.push({ study, round: `${seed}/${file.replace(".json", "")}`, decision: replayed.decision, reasons: replayed.reasons,
        changed: replayed.decision !== r.gate.decision || JSON.stringify(replayed.reasons) !== JSON.stringify(r.gate.reasons) })
    }
}
const legacyRoot = join(likeness, ".local/continuous-learning-2026-10-11/run-001")
const legacyProtocol = JSON.parse(readFileSync(join(legacyRoot, "protocol.json")))
const legacy = JSON.parse(readFileSync(join(legacyRoot, "report.json"))).rounds.filter(r => r.candidate).map(r => {
  const a = port.semanticChangeAcrossTasks(r.parent.semantic.semanticText, r.candidate.semantic.semanticText, legacyProtocol.tasks)
  return { round: r.round, recordedStringChanged: r.semanticChanged, ...a }
})
const expected = a2.rounds.filter(r => r.status === "REPLAYED").map(r => ({ study: r.study, round: r.round, changed: r.decisionChanged, decision: r.replayedDecision }))
const replayMatches = JSON.stringify(expected) === JSON.stringify(decisions.map(({ study, round, changed, decision }) => ({ study, round, changed, decision })))
const passed = pairs.length > 0 && pairs.every(p => p.same) && replayMatches
console.log(JSON.stringify({
  schema: "hswm-weak-link-harness-parity/v1",
  inputs: { moduleSha256: sha(readFileSync(join(hswm, MODULE))), portSha256: sha(readFileSync(join(likeness, PORT))),
            gateModuleSha256: sha(readFileSync(join(likeness, "dist/continuous-learning.js"))) },
  totals: { rulePairsTimesControllers: pairs.length, agreeing: pairs.filter(p => p.same).length,
            booleanBasis: pairs.filter(p => p.port.basis === "BOOLEAN_FUNCTION").length,
            replayedRounds: decisions.length, decisionsChanged: decisions.filter(d => d.changed).length, replayMatchesA2: replayMatches },
  step: { K2: passed ? "DONE" : "FAILED" }, legacyRun: legacy, pairs, decisions }, null, 2))
