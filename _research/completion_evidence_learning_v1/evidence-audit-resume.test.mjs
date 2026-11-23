import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { Effect } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { readAuditResumeRows } from "./check.mjs"
import { cases, sha256 } from "./domain.mts"
import { schedule } from "./guards.mts"
import { controlledProtocol } from "./matched-observations.mts"
import { claimEpisode, inventory, releaseEpisode } from "./run.mjs"

const run = Effect.runPromise
const filenames = ["request.json", "request.body", "response.json", "response.body", "tokens.json"]
const order = schedule()
const trainingEnd = order.filter(e => e.arm === "development" || e.mode === "TRAIN").length
const fixture = async (t, count) => {
  const root = await mkdtemp(join(tmpdir(), "evidence-resume-test-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const dir of ["rows", "attempts", "wire"]) await mkdir(join(root, dir))
  const write = (name, value) => writeFile(join(root, name), JSON.stringify(value))
  for (const [index, episode] of order.slice(0, count).entries()) {
    const pid = process.pid + index + 1
    const filename = `${episode.label}.json`
    await write(`attempts/${filename}`, { ...episode, pid })
    await write(`rows/${filename}`, { ...episode, pid, freshProcess: true, result: {}, calls: 1, tokens: 10,
      status: "ABSTAINED", correct: false, wireIds: [index + 1], policyBefore: "policy", policyAfter: "policy" })
    for (const suffix of filenames) await write(`wire/${index + 1}-${suffix}`, { scripted: true })
  }
  return { root, write }
}

test("reads each closed episode in registered order and keeps an already completed AUDIT", async t => {
  const { root } = await fixture(t, trainingEnd + 1)
  const before = await inventory(root)
  const saved = await run(readAuditResumeRows(root))
  assert.deepEqual(saved.map(item => item.label), order.slice(0, trainingEnd + 1).map(item => item.label))
  assert.equal(saved.at(-1).label, "frozen-test-psr-finite")
  assert.equal(saved.reduce((tokens, item) => tokens + item.tokens, 0), 150)
  assert.deepEqual(await inventory(root), before)
})

test("refuses missing training, busy or completed study, and unresolved provider evidence", async t => {
  const incomplete = await fixture(t, trainingEnd - 1)
  await assert.rejects(run(readAuditResumeRows(incomplete.root)), /Unfinished/)
  const { root, write } = await fixture(t, trainingEnd)
  for (const name of ["worker.lock", "summary.json"]) {
    await write(name, {})
    await assert.rejects(run(readAuditResumeRows(root)), /unlocked, unfinished/)
    await unlink(join(root, name))
  }
  await write(`wire/${trainingEnd + 1}-tokens.json`, {})
  await assert.rejects(run(readAuditResumeRows(root)), /Unresolved or unregistered provider artifacts/)
  await unlink(join(root, `wire/${trainingEnd + 1}-tokens.json`))
  await unlink(join(root, `wire/${trainingEnd}-response.body`))
  await assert.rejects(run(readAuditResumeRows(root)), /Unresolved or unregistered provider artifacts/)
})

test("rejects an orphan attempt, attempt identity drift, and a reused wire ID", async t => {
  const { root, write } = await fixture(t, trainingEnd)
  const completed = order[trainingEnd - 1], next = order[trainingEnd]
  await write(`attempts/${next.label}.json`, { ...next, pid: process.pid })
  await assert.rejects(run(readAuditResumeRows(root)), /Unfinished/)
  await unlink(join(root, "attempts", `${next.label}.json`))
  const filename = `attempts/${completed.label}.json`
  const attempt = JSON.parse(await readFile(join(root, filename), "utf8"))
  await write(filename, { ...attempt, pid: attempt.pid + 1 })
  await assert.rejects(run(readAuditResumeRows(root)), /Attempt\/row identity mismatch/)
  await write(filename, attempt)
  const rowName = `rows/${completed.label}.json`, row = JSON.parse(await readFile(join(root, rowName), "utf8"))
  await write(rowName, { ...row, wireIds: [trainingEnd - 1] })
  await assert.rejects(run(readAuditResumeRows(root)), /Incomplete or reordered provider calls/)
})

test("a duplicate worker cannot retain a lock without creating an attempt; only one next worker may claim", async t => {
  const { root } = await fixture(t, trainingEnd)
  await assert.rejects(run(claimEpisode(root, order[trainingEnd - 1])), /Duplicate\/out-of-order episode/)
  assert.equal((await run(readAuditResumeRows(root))).length, trainingEnd)
  const next = order[trainingEnd]
  const claims = await Promise.allSettled([run(claimEpisode(root, next)), run(claimEpisode(root, next))])
  assert.equal(claims.filter(item => item.status === "fulfilled").length, 1)
  await assert.rejects(run(readAuditResumeRows(root)), /unlocked, unfinished/)
  await run(releaseEpisode(root, next.label))
  await assert.rejects(run(readAuditResumeRows(root)), /Unfinished/)
})

test("the resume-audit CLI checks disclosure and an outstanding worker before any new transport", async t => {
  const { root, write } = await fixture(t, trainingEnd)
  const model = "SCRIPTED_SCOPE_CHECK", expiresAt = new Date(Date.now() + 60000).toISOString()
  await write("pinned-input.json", {})
  const pinPath = join(root, "pinned-input.json")
  await write("plan.json", { ...controlledProtocol, cases, schedule: order, root, expiresAt, model,
    pins: [{ path: pinPath, sha256: sha256(await readFile(pinPath)) }] })
  const planSha256 = sha256(await readFile(join(root, "plan.json")))
  const access = { planSha256, expiresAt, approvalBasis: "SCRIPTED_TEST_WITH_NETWORK_DISABLED" }
  await write("access.json", { ...access, revoked: true })
  await write("model.json", { id: model })
  await write("started.json", { stage: "TRAIN_ONLY", planSha256 })
  await write("pre-evaluation.json", {})
  await write("worker.lock", {})
  const deny = "data:text/javascript,globalThis.fetch=()=>{throw%20new%20Error('unexpected%20transport')}"
  const command = () => promisify(execFile)(process.execPath, ["--import", deny,
    fileURLToPath(new URL("./run.mjs", import.meta.url)), "resume-audit", root])
  await assert.rejects(command(), error => error.code === 1 && /expired or revoked/.test(error.stderr))
  await write("access.json", { ...access, revoked: false })
  await assert.rejects(command(), error => error.code === 1 && /unlocked, unfinished/.test(error.stderr))
})
