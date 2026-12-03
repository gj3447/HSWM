#!/usr/bin/env node
/**
 * Step K1 of the weak-link unblock plan: check the patched continual-harness verifier
 * (HSWM_LIKENESS tools/continuous-learning/graph.mjs) on the recorded 2026-10-11 run, no model call.
 *   legacy  the run as recorded (no semanticChange field): must still verify with string inequality;
 *   forward a temporary copy whose rounds carry the Boolean semanticChange record: must verify;
 *   tamper  the same copy with each decision flipped: must be rejected.
 * Copies go to a temporary directory that is removed afterwards. From the repository root:
 *   node _research/hswm_weak_link_v1/harness_patch_check.mjs
 */
import { createHash } from "node:crypto"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { execFileSync, spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join, resolve, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const hswm = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const likeness = resolve(hswm, "../HSWM_LIKENESS")
const run = join(likeness, ".local/continuous-learning-2026-10-11/run-001")
const sha = data => createHash("sha256").update(data).digest("hex")
const FILES = ["tools/continuous-learning/semantic-change.mjs", "tools/continuous-learning/run.mjs", "tools/continuous-learning/graph.mjs", "test/continuous-learning-semantic-change.test.ts"]
const { semanticChangeAcrossTasks } = await import(pathToFileURL(join(likeness, FILES[0])).href)
const work = mkdtempSync(join(tmpdir(), "hswm-k1-"))
const verify = root => {
  const r = spawnSync("node", [join(likeness, "tools/continuous-learning/graph.mjs"), root, join(work, "out-" + root.split("/").pop())], { cwd: likeness, encoding: "utf8", timeout: 300000 })
  return { exit: r.status, error: r.status === 0 ? null : (r.stderr.match(/Error: ([^\n]+)/)?.[1] ?? "unknown") }
}
const record = (root, flip) => {
  const report = JSON.parse(readFileSync(join(root, "report.json"))), protocol = JSON.parse(readFileSync(join(root, "protocol.json")))
  for (const r of report.rounds.filter(r => r.candidate)) {
    r.semanticChange = semanticChangeAcrossTasks(r.parent.semantic.semanticText, r.candidate.semantic.semanticText, protocol.tasks)
    if (flip) r.semanticChange.changed = !r.semanticChange.changed
    r.semanticChanged = r.semanticChange.changed
    const file = join(root, "rounds", `round-${String(r.round).padStart(3, "0")}`, "result.json")
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file)), semanticChange: r.semanticChange, semanticChanged: r.semanticChanged }))
  }
  writeFileSync(join(root, "report.json"), JSON.stringify(report))
}
try {
  const legacy = verify(run)
  for (const [name, flip] of [["forward", false], ["tamper", true]]) { cpSync(run, join(work, name), { recursive: true }); record(join(work, name), flip) }
  const forward = verify(join(work, "forward")), tamper = verify(join(work, "tamper"))
  const done = legacy.exit === 0 && forward.exit === 0 && tamper.exit !== 0 && tamper.error === "Semantic change was not recomputed from the recorded rules"
  console.log(JSON.stringify({
    schema: "hswm-weak-link-harness-patch-check/v1",
    repository: "HSWM_LIKENESS", commit: execFileSync("git", ["log", "-1", "--format=%H", "--", ...FILES], { cwd: likeness, encoding: "utf8" }).trim(),
    files: Object.fromEntries(FILES.map(f => [f, sha(readFileSync(join(likeness, f)))])),
    run: ".local/continuous-learning-2026-10-11/run-001", runReportSha256: sha(readFileSync(join(run, "report.json"))),
    verifier: { legacy, forward, tamper }, step: { K1: done ? "DONE" : "FAILED" } }, null, 2))
} finally { rmSync(work, { recursive: true, force: true }) }
