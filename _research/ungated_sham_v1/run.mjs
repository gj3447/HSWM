#!/usr/bin/env node
/**
 * Re-audit GATED, CONTROL and UNGATED states of the 2026-10-15 assisted continual-learning study.
 *
 *   node _research/ungated_sham_v1/run.mjs plan
 *       Checks every prerequisite without a model call: source files and their hashes,
 *       state roots and canonical digests, audit case counts and the planned call count.
 *   node _research/ungated_sham_v1/run.mjs run NEW_OUT APPROVAL_JSON
 *       Requires a current approval (see protocol.v1.json `prerequisite`). Writes only under NEW_OUT.
 *
 * The study's predict path and transport are imported read-only from HSWM_LIKENESS; their bytes are
 * hashed into the plan so a changed harness fails closed.
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { join, resolve, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const hswm = resolve(here, "../..")
const likeness = resolve(hswm, "../HSWM_LIKENESS")
const protocolPath = join(here, "protocol.v1.json")
const protocol = JSON.parse(readFileSync(protocolPath, "utf8"))
const study = resolve(hswm, protocol.source_study.root)
const sha = data => createHash("sha256").update(data).digest("hex")
const harnessFiles = ["tools/continuous-learning/native.mjs", "tools/continuous-learning/io.mjs",
  "tools/continuous-learning-v2/transport-assisted.mjs", "dist/continuous-learning.js", "dist/continuous-learning-induction.js"]
const ARMS = { GATED: r => r.effectiveRoot, CONTROL: r => r.controlRoot, UNGATED: r => r.candidateRoot }
const ORDERS = [["GATED", "CONTROL", "UNGATED"], ["CONTROL", "UNGATED", "GATED"]]

const need = (ok, message) => { if (!ok) throw new Error(message) }

function plan() {
  const harness = harnessFiles.map(path => {
    const full = join(likeness, path)
    need(existsSync(full), `NOT_READY: missing harness file ${path}`)
    return { path, sha256: sha(readFileSync(full)) }
  })
  const studyProtocol = JSON.parse(readFileSync(join(study, "protocol.json"), "utf8"))
  const cases = studyProtocol.cases.filter(c => c.split === "audit")
  need(cases.length === 64, `NOT_READY: expected 64 audit cases, found ${cases.length}`)
  const seeds = protocol.source_study.seeds.map(seed => {
    const run = join(study, `seed-${seed}`)
    const round = JSON.parse(readFileSync(join(run, "round-2.json"), "utf8"))
    need(round.gate && round.effectiveRoot !== round.candidateRoot, `NOT_READY: seed ${seed} round 2 was not held by the gate`)
    const states = Object.fromEntries(Object.entries(ARMS).map(([arm, pick]) => {
      const root = pick(round)
      need(existsSync(join(run, root)), `NOT_READY: seed ${seed} state ${root} missing`)
      return [arm, root]
    }))
    return { seed, states, candidateCanonicalSha256: round.candidate?.canonicalSha256 ?? null,
             effectiveCanonicalSha256: round.effectiveState?.canonicalSha256 ?? null }
  })
  const chunks = studyProtocol.tasks.map(t => Math.ceil(cases.filter(c => c.task === t).length / 8)).reduce((a, b) => a + b, 0)
  const calls = chunks * Object.keys(ARMS).length * seeds.length
  need(calls === protocol.execution.calls, `planned calls ${calls} differ from protocol ${protocol.execution.calls}`)
  return { contract: "hswm-ungated-sham-plan/v1", protocolSha256: sha(readFileSync(protocolPath)), harness,
           studyProtocolSha256: sha(readFileSync(join(study, "protocol.json"))), seeds, calls }
}

async function run(out, approvalPath) {
  const p = plan()
  const approval = JSON.parse(readFileSync(approvalPath, "utf8"))
  need(approval.purpose === protocol.contract && approval.maximumProviderCalls >= p.calls &&
       Date.parse(approval.expiresAt) > Date.now() && typeof approval.revocation === "string" &&
       approval.endpoint === "http://127.0.0.1:18801/v1", "NOT_READY: approval missing, expired or out of scope")
  need(!existsSync(out), "output directory must be new")
  const { Effect } = await import(pathToFileURL(join(likeness, "node_modules/effect/dist/esm/index.js")).href)
  const { loadNative } = await import(pathToFileURL(join(likeness, "tools/continuous-learning/native.mjs")).href)
  const { directory, write } = await import(pathToFileURL(join(likeness, "tools/continuous-learning/io.mjs")).href)
  const { actorEvent, assessBits } = await import(pathToFileURL(join(likeness, "dist/continuous-learning.js")).href)
  const { transport } = await import(pathToFileURL(join(likeness, "tools/continuous-learning-v2/transport-assisted.mjs")).href)
  const cell = { base_url: approval.endpoint, model: "qwen3-4b-real", max_tokens: 1024 }
  const studyProtocol = JSON.parse(readFileSync(join(study, "protocol.json"), "utf8"))
  const program = Effect.gen(function* () {
    yield* directory(out)
    yield* write(join(out, "plan.json"), JSON.stringify(p, null, 2) + "\n")
    const native = yield* loadNative(hswm)
    const results = []
    for (const s of p.seeds) {
      yield* directory(join(out, `seed-${s.seed}`))
      const t = transport(cell, join(out, `seed-${s.seed}`), s.seed)
      for (const [ti, task] of studyProtocol.tasks.entries()) {
        const cases = studyProtocol.cases.filter(c => c.task === task && c.split === "audit")
        for (const arm of ORDERS[ti % 2]) {
          const path = join(study, `seed-${s.seed}`, s.states[arm])
          const before = yield* native.state(path), chunks = []
          for (let i = 0; i < cases.length; i += 8) {
            const part = cases.slice(i, i + 8)
            const r = yield* Effect.either(native.predict(path, actorEvent(part), cell, t.http))
            chunks.push(r._tag === "Right" ? r.right.prediction : null)
          }
          const after = yield* native.state(path)
          need(after.canonicalSha256 === before.canonicalSha256, "Prediction changed a source state")
          const bits = chunks.every((c, k) => c && new RegExp(`^[01]{${cases.slice(k * 8, k * 8 + 8).length}}$`).test(c)) ? chunks.join("") : null
          results.push({ seed: s.seed, task, arm, state: s.states[arm], canonicalSha256: before.canonicalSha256, assessment: assessBits(cases, bits) })
        }
      }
    }
    yield* write(join(out, "results.json"), JSON.stringify({ contract: "hswm-ungated-sham-result/v1", results }, null, 2) + "\n")
    return results.length
  })
  console.log(JSON.stringify({ status: "RUN_COMPLETE", observations: await Effect.runPromise(program) }))
}

const [action, out, approval] = process.argv.slice(2)
if (action === "plan") console.log(JSON.stringify(plan(), null, 2))
else if (action === "run" && out && approval) await run(resolve(out), resolve(approval))
else { console.error("usage: plan | run NEW_OUT APPROVAL_JSON"); process.exitCode = 2 }
