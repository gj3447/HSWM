import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { once } from "node:events"
import { chmod, mkdtemp, mkdir, readFile, readdir, rm, unlink, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { Effect, Either } from "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js"
import { checkAuditPrefix, readAuditResumeRows } from "./check.mjs"
import { cases, protocol, sha256 } from "./domain.mts"
import { schedule } from "./guards.mts"
import { controlledProtocol, projectTrainingObservations, sharedObservationArms } from "./matched-observations.mts"
import { claimEpisode, inventory, releaseEpisode, loadRuntime, policies, withStore, ledger, matchedEntryContrast } from "./run.mjs"
import { sourceIds } from "./corpus.mjs"
import { config, seed, target } from "./bootstrap.mjs"
import { evidenceDispatchContract, evidenceDispatchDirectory } from "./evidence-dispatch-journal.mjs"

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

const fixtureNodes = () => ["root", ...sourceIds].map(id => {
    const edges = id === "root" ? sourceIds.map(next => ({
      id: next, link: `root_${next}`, resource: next, enteredRole: "from", exitedRole: "to", next
    })) : []
    return { id, edges, source: `Exact locally authored passage for ${id} in the crash test.`, ancestors: id === "root" ? [] : ["root"],
      navigation: { schema: "usl-agent-context/v1", focus: id, planDigest: `sha256:${"a".repeat(64)}`,
        meanings: [{ name: "next", roles: [{ name: "from" }, { name: "to" }] }],
        links: edges.map(edge => ({ name: edge.link, meaning: "next", participants: [
          { role: "from", resource: id }, { role: "to", resource: edge.resource }
        ] })), paths: edges.map(edge => ({ resource: edge.resource, steps: [{ link: edge.link,
          meaning: "next", from: id, to: edge.resource, enteredRole: "from", exitedRole: "to" }] })),
        interpretation: { semanticTruth: "NOT_EVALUATED", reachability: "NOT_OBSERVED", execution: "NOT_PLANNED" } } }
  })

const crashCases = [
  { archived: true, resumeFollow: true, name: "continues a stopped TRAIN through the registered CLI with one claimant" },
  { archived: true, audit: true, matched: true, resumeFollow: true, name: "continues a stopped matched AUDIT through the registered CLI" },
  { archived: true, resumeFollow: true, resumedCrash: true, name: "continues and recovers a stopped TRAIN continuation worker" },
  { archived: true, normalHandoff: "before-row", name: "finalizes a committed normal TRAIN when killed before staging its row" },
  { archived: false, name: "inspects the durable TRAIN prefix after the worker is killed with a second request in flight" },
  { archived: true, name: "rebuilds exact response files after the worker is killed following response publication" },
  { archived: true, audit: true, name: "finalizes a killed AUDIT from its stored response without writing W" },
  { archived: true, audit: true, matched: true, name: "finalizes a killed matched AUDIT across publication interruptions" },
  { archived: true, normalHandoff: "unlock", name: "releases a killed TRAIN worker after the normal row was published" },
  { archived: true, audit: true, normalHandoff: "descriptor", name: "publishes the staged row of a killed normal AUDIT worker" }
]
for (const { archived, audit = false, matched = false, normalHandoff, resumeFollow = false, resumedCrash = false, name } of crashCases)
test(name, { timeout: 110000 }, async t => {
  const { root, write } = await fixture(t, 0)
  const index = order.findIndex(episode => matched ? episode.arm === "observations" : episode.mode === (audit ? "AUDIT" : "TRAIN"))
  const episode = order[index]
  const firstCase = cases.find(candidate => candidate.id === episode.caseId)
  assert.ok(firstCase?.sourceId)
  for (const item of order.slice(0, index)) await write(`rows/${item.label}.json`, item)
  const arms = matched ? sharedObservationArms : [episode.arm]
  for (const directory of ["stores", ...arms.map(arm => "stores/" + arm), evidenceDispatchDirectory]) {
    await mkdir(join(root, directory), { mode: 0o700 })
  }
  const nodes = fixtureNodes()
  const model = "LOCAL_CRASH_FIXTURE", expiresAt = new Date(Date.now() + 120000).toISOString()
  const cli = fileURLToPath(new URL("./run.mjs", import.meta.url))
  const pins = [cli, fileURLToPath(new URL("./evidence-dispatch-journal.mjs", import.meta.url))]
  const plan = { ...(matched ? controlledProtocol : protocol), cases, schedule: order, root, expiresAt, model, nodes, dispatchJournal: evidenceDispatchContract,
    pins: await Promise.all(pins.map(async path => ({ path, sha256: sha256(await readFile(path)) }))) }
  await write("plan.json", plan)
  const planSha256 = sha256(await readFile(join(root, "plan.json")))
  await write("access.json", { revoked: false, expiresAt, planSha256, approvalBasis: "Isolated local transport fixture" })
  await write("model.json", { id: model })
  const r = await run(loadRuntime())
  const observations = matched ? Buffer.from(projectTrainingObservations(order.filter(row => row.mode === "TRAIN").map(row => ({
    caseId: row.caseId, question: cases.find(c => c.id === row.caseId).question,
    hops: [{ step: { atomUid: "step:root" }, selectedOperator: "direct", action: { action: "ABSTAIN" }, assessment: { reward: 0 } }]
  })))) : null
  const snapshots = {}
  let matchedObservationContent
  for (const arm of arms) {
    snapshots[arm] = await run(withStore(r, root, arm, Effect.gen(function* () {
      const runtime = yield* r.CanonicalAtomV2DurableRuntime
      yield* seed(r, runtime, nodes, matched ? { ...config, alpha: plan.explorationAlpha } : config)
      if (observations !== null) {
        matchedObservationContent = yield* runtime.stageContent("application/vnd.hswm.matched-train-observations-v1+json", observations)
      }
      return yield* policies(runtime)
    })))
  }
  if (matched) await write("pre-evaluation.json", { snapshots, matchedObservationContent,
    entryContrast: await run(matchedEntryContrast(r, root, { ...plan, cases: [firstCase] }, matchedObservationContent, snapshots)) })

  const received = []
  let signalNextRequest
  const nextRequest = new Promise(resolve => { signalNextRequest = resolve })
  const secondResponse = Buffer.from(JSON.stringify({
    usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 }, choices: [{
      message: { content: JSON.stringify({ prediction: JSON.stringify({ action: "ANSWER", answer: "SUPPORTED",
        citations: [{ sourceId: firstCase.sourceId, quote: nodes.find(node => node.id === firstCase.sourceId).source }] }),
        uncertainty: "local HTTP fixture" }) }
    }]
  }))
  let worker, killed = false, allowFollowup = false
  const server = createServer((req, res) => {
    const chunks = []
    req.on("data", chunk => chunks.push(chunk))
    req.on("end", () => {
      received.push(Buffer.concat(chunks))
      if (received.length === 1 || allowFollowup && received.length === 3) {
        const send = () => {
          res.setHeader("content-type", "application/json")
          res.end(JSON.stringify({ usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 }, choices: [{
          message: { content: JSON.stringify({ prediction: JSON.stringify({ action: "FOLLOW", edgeId: firstCase.sourceId }),
            uncertainty: "local HTTP fixture" }) }
          }] }))
        }
        if (received.length === 3) signalNextRequest(send)
        else send()
      } else if (received.length === 2) {
        if (archived) res.end(secondResponse)
        else {
          killed = worker.kill("SIGKILL")
          req.socket.destroy()
        }
      } else if (allowFollowup && received.length === 4) res.end(secondResponse)
      else req.socket.destroy()
    })
  })
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  await once(server.listen(0, "127.0.0.1"), "listening")
  const storageOnly = "data:text/javascript," + encodeURIComponent("globalThis.fetch=()=>{throw new Error('unexpected network')}")
  // The live worker has already published and synced the response when it first
  // probes this projection path. The shim kills only the test subprocess.
  const rowPathForWorker = join(root, "rows", episode.label + ".json")
  const descriptorPath = join(root, "episode-handoffs", "2.json")
  const workerLock = join(root, "worker.lock")
  const workerCrash = (method, index, expected) => `
    import fs from "node:fs/promises";
    import {syncBuiltinESMExports} from "node:module";
    const saved=fs[${JSON.stringify(method)}];
    fs[${JSON.stringify(method)}]=(...args)=>{
      if(args[${index}]===${JSON.stringify(expected)}) process.kill(process.pid,"SIGKILL");
      return saved(...args);
    };
    syncBuiltinESMExports();
  `
  const crashPoint = resumeFollow ? "" : normalHandoff === "unlock" ? workerCrash("unlink", 0, workerLock) :
    normalHandoff === "descriptor" ? workerCrash("link", 1, descriptorPath) :
      normalHandoff === "before-row" ? workerCrash("link", 1, join(root, "episode-handoffs", "2-worker-row.json")) : archived ? `
    import fs from "node:fs/promises";
    import {syncBuiltinESMExports} from "node:module";
    const lstat=fs.lstat;
    fs.lstat=(path,...args)=>{
      if(path===${JSON.stringify(join(root, "wire", "2-response.body"))}) process.kill(process.pid,"SIGKILL");
      return lstat(path,...args);
    };
    syncBuiltinESMExports();
  ` : ""
  const loopbackImport = (failpoint, stopBetweenHops = false) => "data:text/javascript," + encodeURIComponent(`
    ${failpoint}
    const fetchLocal=globalThis.fetch;
    let tokenizations=0;
    globalThis.fetch=(url,options)=>{
      if(url==="http://127.0.0.1:18801/tokenize") {
        if(${stopBetweenHops} && ++tokenizations===2) process.kill(process.pid,"SIGKILL");
        return Promise.resolve(Response.json({count:20,max_model_len:8192}));
      }
      if(url==="http://127.0.0.1:18801/v1/chat/completions")
        return fetchLocal("http://127.0.0.1:${server.address().port}/v1/chat/completions",options);
      throw new Error("unexpected network route");
    };
  `)
  const args = ["worker", root, episode.arm, episode.caseId, episode.label, episode.mode]
  worker = spawn(process.execPath, ["--import", loopbackImport(crashPoint, resumeFollow), cli, ...args], { timeout: 30000, killSignal: "SIGKILL" })
  let stderr = ""
  worker.stderr.on("data", chunk => { stderr += chunk })
  worker.stdout.resume()
  t.after(() => { if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL") })
  const exited = await once(worker, "close")
  const diagnostics = worker.signalCode === "SIGKILL" ? [] :
    await Promise.all((await readdir(root)).filter(file => /^failure-/.test(file)).map(file => readFile(join(root, file), "utf8")))
  assert.deepEqual(exited, [null, "SIGKILL"], [stderr, ...diagnostics].join("\n"))
  if (!archived) assert.equal(killed, true, stderr)
  assert.equal(received.length, resumeFollow ? 1 : 2)
  const workerClaim = JSON.parse(await readFile(join(root, "worker.lock"), "utf8"))
  assert.equal(workerClaim.pid, worker.pid)
  const snapshot = await inventory(root)
  const inspect = () => promisify(execFile)(process.execPath, ["--import", storageOnly, cli, "inspect-dispatch", root], { timeout: 10000 })
  const recover = () => promisify(execFile)(process.execPath, ["--import", storageOnly, cli, "recover-dispatch", root, "2"], { timeout: 10000 })
  const checked = JSON.parse((await inspect()).stdout)
  assert.equal(checked.completed[0].requestSha256, sha256(received[0]))
  const after = await run(withStore(r, root, episode.arm, Effect.gen(function* () {
    return yield* policies(yield* r.CanonicalAtomV2DurableRuntime)
  }), true))
  assert.equal(after.find(atom => atom.key.atomUid === "policy:root").key.revisionId, audit ? 0 : 1)
  assert.equal(after.find(atom => atom.key.atomUid === `policy:${firstCase.sourceId}`).key.revisionId, normalHandoff && !audit ? 1 : 0)
  assert.deepEqual(await inventory(root), snapshot)
  if (resumeFollow) {
    assert.equal(checked.status, "RESPONSE_PREFIX_RECORDED")
    assert.equal(checked.completed.length, 1)
    assert.deepEqual(await run(ledger(root, plan)), { calls: 1, tokens: 25 })
    const claimBefore = await readFile(workerLock)
    const readNative = () => run(withStore(r, root, episode.arm, Effect.gen(function* () {
      const runtime = yield* r.CanonicalAtomV2DurableRuntime
      return { snapshot: yield* runtime.snapshot, history: yield* runtime.history }
    }), true))
    const held = await readNative()
    const command = (mode, ordinal, preload) => promisify(execFile)(process.execPath,
      ["--import", preload, cli, mode, root, String(ordinal)], { timeout: 25000 })
    await assert.rejects(command("finalize-archived-episode", 1, storageOnly),
      error => error.code === 1 && /does not end the episode/.test(error.stderr))
    assert.deepEqual(await readFile(workerLock), claimBefore)
    assert.equal(received.length, 1)

    let closed
    if (resumedCrash) {
      await assert.rejects(command("resume-archived-episode", 1, loopbackImport(workerCrash("link", 1, rowPathForWorker))),
        error => error.signal === "SIGKILL" && !error.killed)
      assert.equal(received.length, 2)
      assert.deepEqual(await readFile(workerLock), claimBefore)
      await assert.rejects(readFile(rowPathForWorker), { code: "ENOENT" })
      const continuation = JSON.parse((await inspect()).stdout).completed[1]
      assert.notEqual(continuation.worker.pid, worker.pid)
      const witnessPath = join(root, "worker-continuations", continuation.worker.pid + ".json")
      const originalWitness = await readFile(witnessPath), witness = JSON.parse(originalWitness)
      await chmod(witnessPath, 0o600)
      await writeFile(witnessPath, JSON.stringify({ ...witness, previous: { ...witness.previous, responseSha256: "0".repeat(64) } }))
      await chmod(witnessPath, 0o400)
      await assert.rejects(command("finalize-archived-episode", 2, storageOnly),
        error => error.code === 1 && /missing an exact continuation/.test(error.stderr))
      assert.deepEqual(await readFile(workerLock), claimBefore)
      await chmod(witnessPath, 0o600)
      await writeFile(witnessPath, originalWitness)
      await chmod(witnessPath, 0o400)
      closed = JSON.parse((await command("finalize-archived-episode", 2, storageOnly)).stdout)
      assert.equal(closed.providerCalls, 0)
    } else {
      const resume = () => command("resume-archived-episode", 1, loopbackImport(""))
      const competing = await Promise.allSettled([resume(), resume()])
      const successful = competing.filter(value => value.status === "fulfilled")
      assert.equal(successful.length, 1, JSON.stringify(competing))
      assert.equal(competing.filter(value => value.status === "rejected" &&
        /last settled response|handoff gate unavailable or busy/.test(value.reason.stderr)).length, 1)
      closed = JSON.parse(successful[0].value.stdout)
      assert.equal(closed.providerCalls, 1)
      assert.equal(closed.resumedFromOrdinal, 1)
      assert.equal(closed.finalOrdinal, 2)
    }
    assert.equal(closed.workerClaimReleased, true)
    assert.equal(closed.status, "ANSWERED")
    await assert.rejects(readFile(workerLock), { code: "ENOENT" })
    assert.equal(received.length, 2)
    const dispatch = JSON.parse((await inspect()).stdout).completed
    assert.deepEqual(dispatch.map(value => value.ordinal), [1, 2])
    assert.equal(dispatch[0].worker.pid, worker.pid)
    assert.notEqual(dispatch[1].worker.pid, worker.pid)
    const witness = JSON.parse(await readFile(join(root, "worker-continuations", dispatch[1].worker.pid + ".json")))
    assert.equal(witness.originalPid, worker.pid)
    assert.equal(witness.previous.responseSha256, dispatch[0].responseSha256)
    assert.equal(witness.previous.checkpointSha256, dispatch[0].checkpoint.sha256)
    assert.equal(witness.previous.worker.pid, worker.pid)
    assert.deepEqual(await run(ledger(root, plan)), { calls: 2, tokens: 51 })
    const row = JSON.parse(await readFile(rowPathForWorker))
    assert.equal(row.pid, worker.pid)
    assert.deepEqual(row.wireIds, [1, 2])
    assert.equal(row.result.wireBytes, received.reduce((total, body) => total + body.byteLength, 0))
    assert.equal(row.beforeRevision + (audit ? 0 : 2), row.afterRevision)
    const completed = await readNative()
    assert.ok(completed.history.length >= held.history.length)
    assert.deepEqual(completed.history.slice(0, held.history.length), held.history)
    assert.equal(completed.history.length - held.history.length, audit ? 0 : 1)
    const archivedReceipt = JSON.parse((await command("finalize-archived-episode", 2, storageOnly)).stdout)
    assert.equal(archivedReceipt.alreadyFinalized, true)
    assert.equal(archivedReceipt.providerCalls, 0)
    assert.equal(received.length, 2)

    const next = order[index + 1]
    allowFollowup = true
    const followup = promisify(execFile)(process.execPath,
      ["--import", loopbackImport(""), cli, "worker", root, next.arm, next.caseId, next.label, next.mode], { timeout: 25000 })
    const send = await Promise.race([nextRequest, followup.then(() => { throw new Error("Worker completed before reaching transport") })])
    send()
    assert.equal(JSON.parse((await followup).stdout).status, "ANSWERED")
    const nextRow = JSON.parse(await readFile(join(root, "rows", next.label + ".json")))
    assert.equal(nextRow.policyBefore, row.policyAfter)
    assert.deepEqual(nextRow.wireIds, [3, 4])
    assert.deepEqual(await run(ledger(root, plan)), { calls: 4, tokens: 102 })
    if (process.env.HSWM_WORKER_CRASH_EVIDENCE === "1") console.log(JSON.stringify({
      evidence: "EVIDENCE_CLI_PREFIX_CONTINUED", mode: episode.mode, matched, resumedCrash, originalPid: worker.pid,
      resumePid: dispatch[1].worker.pid, originalOrdinal: 1, resumedOrdinal: 2, predecessorSha256: witness.previous.checkpointSha256,
      providerCallsForContinuation: 1, completedCalls: row.calls, completedTokens: row.tokens, wireBytes: row.result.wireBytes,
      beforeRevision: row.beforeRevision, afterRevision: row.afterRevision, nativePrefixPreserved: true,
      duplicateSuppressed: !resumedCrash, changedWitnessRejected: resumedCrash, nextWireIds: nextRow.wireIds,
      nextPolicyChainMatched: true, modelCalls: 0,
    }))
    return
  }
  if (normalHandoff === "before-row") {
    assert.equal(checked.status, "RESPONSE_PREFIX_RECORDED")
    assert.deepEqual(await run(ledger(root, plan)), { calls: 2, tokens: 51 })
    for (const path of [descriptorPath, rowPathForWorker, join(root, "episode-handoffs", "2-worker-row.json")]) {
      await assert.rejects(readFile(path), { code: "ENOENT" })
    }
    const readNative = () => run(withStore(r, root, episode.arm, Effect.gen(function* () {
      const runtime = yield* r.CanonicalAtomV2DurableRuntime
      return { snapshot: yield* runtime.snapshot, history: yield* runtime.history, policies: yield* policies(runtime) }
    }), true))
    const before = await readNative()
    const policy = before.policies.find(row => row.key.atomUid === `policy:${firstCase.sourceId}`)
    assert.equal(policy.key.revisionId, 1)
    const proofPath = join(root, "replay-proofs", `2-${policy.policy.feedbackSha256}.json`)
    const proofBytes = await readFile(proofPath), proof = JSON.parse(proofBytes)
    assert.equal(proof.origin, "WORKER")
    assert.deepEqual(proof.checkpoint, checked.completed[1].checkpoint)
    assert.deepEqual(proof.proposal.policyKey, policy.key)
    assert.equal(proof.execution.trace.transport.response.sha256, checked.completed[1].responseSha256)
    assert.equal(proof.execution.trace.transport.request.sha256, checked.completed[1].requestSha256)
    assert.equal(proof.responseSha256, sha256(secondResponse))
    const command = name => promisify(execFile)(process.execPath,
      ["--import", storageOnly, cli, name, root, "2"], { timeout: 20000 })
    const finalize = () => command("finalize-archived-episode")
    const lock = await readFile(workerLock)
    const previousFailures = new Set(await readdir(root))
    await assert.rejects(command("replay-archived-hop"), error => error.code === 1)
    const failureFiles = (await readdir(root)).filter(name => /^failure-[0-9]+\.json$/.test(name) && !previousFailures.has(name))
    assert.equal(failureFiles.length, 1)
    const denied = JSON.parse(await readFile(join(root, failureFiles[0])))
    assert.equal(denied.command, "replay-archived-hop")
    assert.equal(denied.failure.code, "EVIDENCE_TRAVERSAL_INVALID")
    assert.equal(denied.failure.detail, "Archived hop's native head moved; refusing replay")
    assert.deepEqual(await readNative(), before)
    await chmod(proofPath, 0o600)
    await writeFile(proofPath, JSON.stringify({ ...proof, assessment: { ...proof.assessment, reward: 1 - proof.assessment.reward } }))
    await chmod(proofPath, 0o400)
    await assert.rejects(finalize(), error => error.code === 1 && /differs from committed feedback/.test(error.stderr))
    assert.deepEqual(await readFile(workerLock), lock)
    await assert.rejects(readFile(rowPathForWorker), { code: "ENOENT" })
    await chmod(proofPath, 0o600)
    await writeFile(proofPath, proofBytes)
    await chmod(proofPath, 0o400)
    const hashes = await inventory(join(root, "replay-proofs"))
    const summaries = (await Promise.all([finalize(), finalize()])).map(out => JSON.parse(out.stdout))
    assert.equal(summaries.filter(row => row.workerClaimReleased).length, 1)
    assert.equal(summaries.filter(row => row.alreadyFinalized).length, 1)
    assert.ok(summaries.every(row => row.providerCalls === 0 && row.calls === 2 && row.tokens === 51))
    assert.deepEqual(await readNative(), before)
    assert.deepEqual(await inventory(join(root, "replay-proofs")), hashes)
    const row = JSON.parse(await readFile(rowPathForWorker))
    assert.equal(row.beforeRevision + 2, row.afterRevision)
    assert.equal(row.afterRevision, before.snapshot.canonical.revision)
    assert.deepEqual(row.result.hops.at(-1).result.execution.trace.traceContent, proof.execution.trace.traceContent)
    assert.deepEqual(row.wireIds, [1, 2])
    assert.equal(row.status, "ANSWERED")
    assert.equal(received.length, 2)
    await assert.rejects(readFile(workerLock), { code: "ENOENT" })
    const next = order[index + 1]
    allowFollowup = true
    const followup = promisify(execFile)(process.execPath,
      ["--import", loopbackImport(""), cli, "worker", root, next.arm, next.caseId, next.label, next.mode], { timeout: 25000 })
    const send = await Promise.race([nextRequest, followup.then(() => { throw new Error("Worker completed before reaching transport") })])
    send()
    const nextSummary = JSON.parse((await followup).stdout)
    assert.equal(nextSummary.status, "ANSWERED")
    const nextRow = JSON.parse(await readFile(join(root, "rows", next.label + ".json")))
    assert.equal(nextRow.policyBefore, row.policyAfter)
    assert.deepEqual(nextRow.wireIds, [3, 4])
    assert.deepEqual(await run(ledger(root, plan)), { calls: 4, tokens: 102 })
    if (process.env.HSWM_WORKER_CRASH_EVIDENCE === "1") console.log(JSON.stringify({
      evidence: "EVIDENCE_NORMAL_TRAIN_BEFORE_ROW", providerCallsDuringFinalization: 0,
      beforeRevision: row.beforeRevision, afterRevision: row.afterRevision, checkedTokens: row.tokens,
      wireIds: row.wireIds, nextWireIds: nextRow.wireIds, finalPolicy: policy.key,
      originalTraceSha256: proof.execution.trace.traceContent.sha256, originalProofSha256: sha256(proofBytes),
      admittedHeadSha256: before.snapshot.journalHead.sha256,
      beforeRowCrash: true, changedFeedbackRejected: true, duplicateAdmissionRejected: true,
      nativeHistoryPreserved: true, successfulReleases: 1, nextPolicyChainMatched: true, modelCalls: 0,
    }))
    return
  }
  if (normalHandoff) {
    assert.equal(checked.status, "RESPONSE_PREFIX_RECORDED")
    assert.deepEqual(await run(ledger(root, plan)), { calls: 2, tokens: 51 })
    assert.deepEqual(await readFile(join(root, "wire", "2-response.body")), secondResponse)
    const stagedPath = join(root, "episode-handoffs", "2-worker-row.json")
    const staged = await readFile(stagedPath), row = JSON.parse(staged)
    const claim = await readFile(workerLock)
    const readNative = () => run(withStore(r, root, episode.arm, Effect.gen(function* () {
      const runtime = yield* r.CanonicalAtomV2DurableRuntime
      const trace = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(row.result.hops.at(-1).result.execution.trace.traceContent)))
      return { snapshot: yield* runtime.snapshot, policies: yield* policies(runtime), trace }
    }), true))
    const before = await readNative()
    const proofs = audit ? null : await inventory(join(root, "replay-proofs"))
    assert.equal(before.trace.transport.request.sha256, checked.completed[1].requestSha256)
    assert.equal(before.trace.transport.response.sha256, checked.completed[1].responseSha256)
    assert.equal(row.beforeRevision + (audit ? 0 : 2), row.afterRevision)
    assert.equal(row.status, "ANSWERED")
    const finalize = () => promisify(execFile)(process.execPath,
      ["--import", storageOnly, cli, "finalize-archived-episode", root, "2"], { timeout: 20000 })
    if (normalHandoff === "descriptor") {
      await assert.rejects(readFile(descriptorPath), { code: "ENOENT" })
      await assert.rejects(readFile(rowPathForWorker), { code: "ENOENT" })
      await chmod(stagedPath, 0o600)
      await writeFile(stagedPath, JSON.stringify({ ...row, correct: !row.correct }))
      await chmod(stagedPath, 0o400)
      await assert.rejects(finalize(), error => error.code === 1 && /differs from evaluation/.test(error.stderr))
      assert.deepEqual(await readFile(workerLock), claim)
      await assert.rejects(readFile(rowPathForWorker), { code: "ENOENT" })
      await chmod(stagedPath, 0o600)
      await writeFile(stagedPath, staged)
      await chmod(stagedPath, 0o400)
    } else {
      assert.deepEqual(await readFile(rowPathForWorker), staged)
      assert.equal(JSON.parse(await readFile(descriptorPath)).rowSha256, sha256(staged))
    }
    const summaries = (await Promise.all([finalize(), finalize()])).map(output => JSON.parse(output.stdout))
    assert.equal(summaries.filter(result => result.workerClaimReleased).length, 1)
    assert.equal(summaries.filter(result => result.alreadyFinalized).length, 1)
    assert.ok(summaries.every(result => result.providerCalls === 0 && result.calls === 2 && result.tokens === 51))
    await assert.rejects(readFile(workerLock), { code: "ENOENT" })
    assert.deepEqual(await readFile(rowPathForWorker), staged)
    assert.deepEqual(await readFile(stagedPath), staged)
    const handoff = JSON.parse(await readFile(descriptorPath))
    assert.equal(handoff.origin, "WORKER")
    assert.equal(handoff.worker.pid, worker.pid)
    assert.equal(handoff.headSha256, before.snapshot.journalHead.sha256)
    assert.equal(handoff.rowSha256, sha256(staged))
    assert.deepEqual(await readNative(), before)
    assert.deepEqual(await run(ledger(root, plan)), { calls: 2, tokens: 51 })
    if (proofs === null) await assert.rejects(readdir(join(root, "replay-proofs")), { code: "ENOENT" })
    else assert.deepEqual(await inventory(join(root, "replay-proofs")), proofs)
    assert.equal(received.length, 2)
    const next = order[index + 1]
    allowFollowup = true
    const followup = promisify(execFile)(process.execPath,
      ["--import", loopbackImport(""), cli, "worker", root, next.arm, next.caseId, next.label, next.mode], { timeout: 25000 })
    const send = await Promise.race([nextRequest, followup.then(() => { throw new Error("Worker completed before reaching transport") })])
    send()
    const nextSummary = JSON.parse((await followup).stdout)
    assert.equal(nextSummary.status, "ANSWERED")
    const nextRow = JSON.parse(await readFile(join(root, "rows", next.label + ".json")))
    assert.equal(nextRow.policyBefore, row.policyAfter)
    assert.deepEqual(nextRow.wireIds, [3, 4])
    assert.deepEqual(await run(ledger(root, plan)), { calls: 4, tokens: 102 })
    assert.equal(received.length, 4)
    if (process.env.HSWM_WORKER_CRASH_EVIDENCE === "1") console.log(JSON.stringify({
      evidence: "EVIDENCE_NORMAL_WORKER_HANDOFF", mode: episode.mode, crashPoint: normalHandoff,
      rowSha256: handoff.rowSha256, nativeHeadSha256: handoff.headSha256,
      beforeRevision: row.beforeRevision, afterRevision: row.afterRevision, wireIds: row.wireIds,
      preservedNativeHeadDuringRecovery: true, preservedWorkerRow: true, tokens: row.tokens, recoveryCalls: 0,
      changedStagedOutcomeRejected: normalHandoff === "descriptor", successfulReleases: 1,
      nextWireIds: nextRow.wireIds, nextPolicyChainMatched: nextRow.policyBefore === row.policyAfter, modelCalls: 0,
    }))
    return
  }
  if (archived) {
    assert.equal(checked.status, "RESPONSE_PREFIX_RECORDED")
    assert.equal(checked.observedTokens, 51)
    assert.equal(checked.completed.length, 2)
    assert.equal(checked.unresolved, null)
    const response = checked.completed[1]
    assert.equal(response.requestSha256, sha256(received[1]))
    assert.equal(response.responseSha256, sha256(secondResponse))
    assert.equal(Number.isFinite(response.elapsedMs), true)
    const bodyPath = join(root, "wire", "2-response.body"), summaryPath = join(root, "wire", "2-response.json")
    for (const path of [bodyPath, summaryPath]) await assert.rejects(readFile(path), { code: "ENOENT" })
    const originalClaim = await readFile(join(root, "worker.lock"))
    const originalStore = await inventory(join(root, "stores"))
    const originalRows = await inventory(join(root, "rows"))
    await writeFile(summaryPath, "{}", { flag: "wx", mode: 0o600 })
    const conflictInventory = await inventory(root)
    await assert.rejects(recover(), error => error.code === 1 && /Existing response projection differs/.test(error.stderr))
    assert.deepEqual(await inventory(root), conflictInventory)
    await unlink(summaryPath)
    const concurrent = await Promise.all([recover(), recover()])
    const outcomes = concurrent.map(result => JSON.parse(result.stdout))
    assert.deepEqual(outcomes.flatMap(result => result.restored).sort(), ["2-response.body", "2-response.json"])
    assert.ok(outcomes.every(result => result.responseSha256 === sha256(secondResponse) && result.elapsedMs === response.elapsedMs))
    assert.deepEqual(await readFile(bodyPath), secondResponse)
    const repaired = JSON.parse(await readFile(summaryPath))
    assert.deepEqual(repaired, { arm: episode.arm, caseId: episode.caseId, label: episode.label,
      elapsedMs: response.elapsedMs, response: JSON.parse(secondResponse) })
    const repairedInventory = await inventory(root)
    assert.deepEqual(JSON.parse((await recover()).stdout).restored, [])
    assert.deepEqual(await inventory(root), repairedInventory)
    assert.deepEqual(await run(ledger(root, plan)), { calls: 2, tokens: 51 })
    const legacy = join(root, evidenceDispatchDirectory, "2-response.json")
    const { elapsedMs: _elapsed, ...legacyResponse } = JSON.parse(await readFile(legacy))
    await chmod(legacy, 0o600)
    await writeFile(legacy, JSON.stringify(legacyResponse))
    await chmod(legacy, 0o400)
    await unlink(summaryPath)
    const rebuiltLegacy = JSON.parse((await recover()).stdout)
    assert.deepEqual(rebuiltLegacy.restored, ["2-response.json"])
    assert.equal(rebuiltLegacy.elapsedMs, null)
    assert.equal(JSON.parse(await readFile(summaryPath)).elapsedMs, null)
    assert.deepEqual(await run(ledger(root, plan)), { calls: 2, tokens: 51 })
    assert.deepEqual(await inventory(join(root, "stores")), originalStore)
    assert.deepEqual(await inventory(join(root, "rows")), originalRows)
    assert.deepEqual(await readFile(join(root, "worker.lock")), originalClaim)
    await assert.rejects(promisify(execFile)(process.execPath, ["--import", storageOnly, cli, ...args], { timeout: 10000 }),
      error => error.code === 1 && /EEXIST/.test(error.stderr))
    assert.equal(received.length, 2)
    if (audit) {
      const native = () => run(withStore(r, root, episode.arm, Effect.gen(function* () {
        const runtime = yield* r.CanonicalAtomV2DurableRuntime
        return { snapshot: yield* runtime.snapshot, history: yield* runtime.history, policies: yield* policies(runtime) }
      }), true))
      const before = await native()
      const command = (preload = storageOnly) => promisify(execFile)(process.execPath,
        ["--import", preload, cli, "finalize-archived-episode", root, "2"], { timeout: 20000 })
      const rowPath = join(root, "rows", episode.label + ".json"), lockPath = join(root, "worker.lock")
      const proofPath = join(root, "replay-proofs", "2-audit.json")
      const interrupt = (method, argument, path) => "data:text/javascript," + encodeURIComponent(`
        import fs from "node:fs/promises";
        import { syncBuiltinESMExports } from "node:module";
        const replace=fs[${JSON.stringify(method)}];
        fs[${JSON.stringify(method)}]=(...args)=>{
          if(args[${argument}]===${JSON.stringify(path)}) process.kill(process.pid,"SIGKILL");
          return replace(...args);
        };
        globalThis.fetch=()=>{throw new Error("unexpected network")};
        syncBuiltinESMExports();
      `)
      await assert.rejects(command(interrupt("link", 1, rowPath)), error => error.signal === "SIGKILL" && !error.killed)
      assert.deepEqual(await readFile(lockPath), originalClaim)
      await assert.rejects(readFile(rowPath), { code: "ENOENT" })
      const saved = await readFile(proofPath), proof = JSON.parse(saved)
      assert.equal(proof.result.status, "AUDITED")
      await chmod(proofPath, 0o600)
      await writeFile(proofPath, JSON.stringify({ ...proof, responseSha256: "0".repeat(64) }))
      await chmod(proofPath, 0o400)
      await assert.rejects(command(), error => error.code === 1 && /Saved AUDIT replay differs/.test(error.stderr))
      assert.deepEqual(await readFile(lockPath), originalClaim)
      await chmod(proofPath, 0o600)
      await writeFile(proofPath, saved)
      await chmod(proofPath, 0o400)
      if (matched) {
        const path = join(root, "pre-evaluation.json"), original = await readFile(path)
        const changed = JSON.parse(original)
        changed.entryContrast.rows[0].arms[episode.arm].candidateId = "not-the-frozen-candidate"
        await writeFile(path, JSON.stringify(changed))
        await assert.rejects(command(), error => error.code === 1 && /registered first-hop selection/.test(error.stderr))
        assert.deepEqual(await readFile(lockPath), originalClaim)
        await assert.rejects(readFile(rowPath), { code: "ENOENT" })
        await writeFile(path, original)
      }
      await assert.rejects(command(interrupt("unlink", 0, lockPath)), error => error.signal === "SIGKILL" && !error.killed)
      const published = await readFile(rowPath)
      assert.deepEqual(await readFile(lockPath), originalClaim)
      const closed = (await Promise.all([command(), command()])).map(result => JSON.parse(result.stdout))
      assert.equal(closed.filter(result => result.workerClaimReleased).length, 1)
      assert.equal(closed.filter(result => result.alreadyFinalized).length, 1)
      assert.ok(closed.every(result => result.providerCalls === 0 && result.calls === 2 && result.tokens === 51))
      await assert.rejects(readFile(lockPath), { code: "ENOENT" })
      assert.deepEqual(await readFile(rowPath), published)
      assert.deepEqual(await readFile(proofPath), saved)
      const row = JSON.parse(published)
      assert.equal(row.status, "ANSWERED")
      assert.deepEqual(row.wireIds, [1, 2])
      assert.deepEqual(row.result.hops.at(-1).result.execution.trace.traceContent, proof.result.execution.trace.traceContent)
      assert.ok(row.result.hops.every(hop => hop.result.proposal === null && hop.result.readback === null))
      assert.equal(row.beforeRevision, row.afterRevision)
      assert.equal(row.policyBefore, row.policyAfter)
      assert.deepEqual(await native(), before)
      assert.deepEqual(await run(ledger(root, plan)), { calls: 2, tokens: 51 })
      assert.equal(received.length, 2)
      const next = order[index + 1]
      allowFollowup = true
      const followup = promisify(execFile)(process.execPath,
        ["--import", loopbackImport(""), cli, "worker", root, next.arm, next.caseId, next.label, next.mode], { timeout: 20000 })
      const send = await Promise.race([nextRequest, followup.then(() => { throw new Error("Worker completed before reaching transport") })])
      send()
      const nextSummary = JSON.parse((await followup).stdout)
      assert.equal(nextSummary.status, "ANSWERED")
      const nextRow = JSON.parse(await readFile(join(root, "rows", next.label + ".json")))
      assert.deepEqual(nextRow.wireIds, [3, 4])
      assert.equal(nextRow.policyBefore, row.policyAfter)
      assert.deepEqual(await native(), before)
      assert.deepEqual(await run(ledger(root, plan)), { calls: 4, tokens: 102 })
      assert.equal(received.length, 4)
      if (process.env.HSWM_WORKER_CRASH_EVIDENCE === "1") console.log(JSON.stringify({
        evidence: "EVIDENCE_ARCHIVED_AUDIT_FINALIZED", matched, episode, wireIds: row.wireIds,
        rowSha256: sha256(published), traceSha256: proof.result.execution.trace.traceContent.sha256,
        policySha256: row.policyAfter, nativeHeadSha256: before.snapshot.journalHead.sha256,
        beforeRevision: row.beforeRevision, afterRevision: row.afterRevision,
        checkedTokens: row.tokens, finalizationProviderCalls: 0, concurrentSuccessfulReleases: 1,
        changedProofRejected: true, changedMatchedSelectionRejected: matched, rowPreservedAfterBothPublicationCrashes: true, nextWireIds: nextRow.wireIds,
        nextPolicyChainMatched: nextRow.policyBefore === row.policyAfter, localHttpRequests: received.length, modelCalls: 0,
      }))
      return
    }
    const beforeReplay = await run(withStore(r, root, "learned", Effect.gen(function* () {
      const runtime = yield* r.CanonicalAtomV2DurableRuntime
      const saved = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(response.checkpoint)))
      const features = { ...saved.features, values: saved.features.values.map((value, index) => index === 1 ? value / 2 : value) }
      const forged = yield* runtime.stageContent(response.checkpoint.mediaType, new TextEncoder().encode(JSON.stringify({ ...saved, features })))
      const mismatch = yield* Effect.either(r.replayArchivedEvidenceHop(runtime, forged, {
        requestSha256: response.requestSha256, response: secondResponse, mode: episode.mode
      }, {
        target: key => target(key.atomUid, key.revisionId + 1),
        evaluate: () => Effect.die("Changed request must be refused before evaluation"),
        admit: () => Effect.die("Changed request must be refused before admission")
      }))
      assert.equal(mismatch._tag, "Left")
      assert.equal(mismatch.left.code, "CONTEXT_EXECUTION_FAILED")
      return yield* runtime.snapshot
    })))
    const replay = () => promisify(execFile)(process.execPath,
      ["--import", storageOnly, cli, "replay-archived-hop", root, "2"], { timeout: 15000 })
    const intentPath = join(root, evidenceDispatchDirectory, "2-intent.json")
    const originalIntent = await readFile(intentPath)
    const { checkpoint: _checkpoint, worker: _worker, ...olderIntent } = JSON.parse(originalIntent)
    await chmod(intentPath, 0o600)
    await writeFile(intentPath, JSON.stringify(olderIntent))
    await chmod(intentPath, 0o400)
    await assert.rejects(replay(), error => error.code === 1 && /exact native checkpoint/.test(error.stderr))
    await chmod(intentPath, 0o600)
    await writeFile(intentPath, originalIntent)
    await chmod(intentPath, 0o400)
    const competitors = await Promise.allSettled([replay(), replay()])
    const accepted = competitors.filter(result => result.status === "fulfilled")
    assert.equal(accepted.length, 1, JSON.stringify(competitors))
    assert.equal(competitors.filter(result => result.status === "rejected" && result.reason.code === 1).length, 1)
    const resumed = JSON.parse(accepted[0].value.stdout)
    assert.equal(resumed.status, "ARCHIVED_HOP_REPLAYED")
    assert.equal(resumed.providerCalls, 0)
    assert.deepEqual(resumed.episode, episode)
    assert.ok(resumed.prior?.trace)
    assert.equal(resumed.prior.policyAfter.atomUid, "policy:root")
    assert.equal(resumed.prior.policyAfter.revisionId, 1)
    assert.equal(resumed.policyAfter.atomUid, `policy:${firstCase.sourceId}`)
    assert.equal(resumed.policyAfter.revisionId, 1)
    const reopened = await run(withStore(r, root, "learned", Effect.gen(function* () {
      const runtime = yield* r.CanonicalAtomV2DurableRuntime
      const trace = JSON.parse(new TextDecoder().decode(yield* runtime.readContent(resumed.trace)))
      assert.equal(trace.transport.request.sha256, response.requestSha256)
      assert.equal(trace.transport.response.sha256, response.responseSha256)
      assert.deepEqual(Buffer.from(yield* runtime.readContent(trace.transport.response)), secondResponse)
      return yield* runtime.snapshot
    }), true))
    assert.equal(reopened.canonical.revision, beforeReplay.canonical.revision + 1)
    assert.deepEqual(reopened.canonical.atoms.find(atom => atom.key.atomUid === "policy:root" && atom.key.revisionId === 1),
      beforeReplay.canonical.atoms.find(atom => atom.key.atomUid === "policy:root" && atom.key.revisionId === 1))
    const replayedStore = await inventory(join(root, "stores"))
    await assert.rejects(replay(), error => error.code === 1)
    assert.deepEqual(await inventory(join(root, "stores")), replayedStore)
    assert.deepEqual(await inventory(join(root, "rows")), originalRows)
    assert.deepEqual(await readFile(join(root, "worker.lock")), originalClaim)
    assert.equal(received.length, 2)
    if (process.env.HSWM_WORKER_CRASH_EVIDENCE === "1") {
      console.log(JSON.stringify({ evidence: "EVIDENCE_RESPONSE_PROJECTION_SIGKILL", signal: worker.signalCode,
        localHttpRequests: received.length, archivedResponses: checked.completed.length, observedTokens: checked.observedTokens,
        responseSha256: response.responseSha256, restoredProjectionFiles: outcomes.flatMap(result => result.restored).length,
        elapsedFromArchive: true, legacyElapsedUnknown: true, conflictRejectedWithoutWrites: true,
        idempotent: true, nativeStoreUnchanged: true, workerClaimRetained: true, modelCalls: 0 }))
      console.log(JSON.stringify({ evidence: "EVIDENCE_ARCHIVED_HOP_REPLAY", ordinal: resumed.ordinal,
        localHttpRequests: received.length, replayProviderCalls: resumed.providerCalls,
        beforeRevision: beforeReplay.canonical.revision, afterRevision: reopened.canonical.revision,
        policyAfter: resumed.policyAfter, priorPolicy: resumed.prior.policyAfter,
        requestSha256: response.requestSha256, responseSha256: response.responseSha256,
        score: resumed.score, mismatchRejectedBeforeEvaluation: true, missingCheckpointRefused: true,
        concurrentReplaySucceeded: accepted.length, duplicateRefused: true, workerClaimRetained: true }))
    }
    const finalized = () => promisify(execFile)(process.execPath,
      ["--import", storageOnly, cli, "finalize-archived-episode", root, "2"], { timeout: 20000 })
    const proofFile = join(root, "replay-proofs", `2-${reopened.canonical.atoms.find(atom =>
      r.canonicalAtomV2KeyId(atom.key) === r.canonicalAtomV2KeyId(resumed.policyAfter)).provenance.evidenceSha256}.json`)
    const proofBytes = await readFile(proofFile)
    const proof = JSON.parse(proofBytes)
    await chmod(proofFile, 0o600)
    await writeFile(proofFile, JSON.stringify({ ...proof, assessment: { ...proof.assessment, reward: 1 - proof.assessment.reward } }))
    await chmod(proofFile, 0o400)
    await assert.rejects(finalized(), error => error.code === 1 && /differs from committed feedback/.test(error.stderr))
    assert.deepEqual(await inventory(join(root, "rows")), originalRows)
    assert.deepEqual(await readFile(join(root, "worker.lock")), originalClaim)
    await chmod(proofFile, 0o600)
    await writeFile(proofFile, proofBytes)
    await chmod(proofFile, 0o400)
    const rowPath = join(root, "rows", `${episode.label}.json`)
    const crashBeforeRow = "data:text/javascript," + encodeURIComponent(`
      import fs from "node:fs/promises";
      import {syncBuiltinESMExports} from "node:module";
      const link=fs.link;
      fs.link=(from,to)=>{
        if(to===${JSON.stringify(rowPath)}){
          process.kill(process.pid,"SIGKILL");
          return new Promise(()=>{});
        }
        return link(from,to);
      };
      globalThis.fetch=()=>{throw new Error("unexpected network")};
      syncBuiltinESMExports();
    `)
    await assert.rejects(promisify(execFile)(process.execPath,
      ["--import", crashBeforeRow, cli, "finalize-archived-episode", root, "2"], { timeout: 20000 }),
    error => error.signal === "SIGKILL" && !error.killed)
    assert.deepEqual(await inventory(join(root, "rows")), originalRows)
    assert.deepEqual(await readFile(join(root, "worker.lock")), originalClaim)
    const stagedRowBytes = await readFile(join(root, "episode-handoffs", "2-row.json"))
    const crashAtRelease = "data:text/javascript," + encodeURIComponent(`
      import fs from "node:fs/promises";
      import {syncBuiltinESMExports} from "node:module";
      const unlink=fs.unlink;
      fs.unlink=(path,...args)=>{
        if(path===${JSON.stringify(join(root, "worker.lock"))}){
          process.kill(process.pid,"SIGKILL");
          return new Promise(()=>{});
        }
        return unlink(path,...args);
      };
      globalThis.fetch=()=>{throw new Error("unexpected network")};
      syncBuiltinESMExports();
    `)
    await assert.rejects(promisify(execFile)(process.execPath,
      ["--import", crashAtRelease, cli, "finalize-archived-episode", root, "2"], { timeout: 20000 }),
    error => error.signal === "SIGKILL" && !error.killed)
    const originalRowBytes = await readFile(rowPath)
    assert.deepEqual(originalRowBytes, stagedRowBytes)
    assert.deepEqual(await readFile(join(root, "worker.lock")), originalClaim)
    const handoffBefore = await readFile(join(root, "episode-handoffs", "2.json"))
    await chmod(rowPath, 0o600)
    await writeFile(rowPath, Buffer.concat([originalRowBytes, Buffer.from("\n")]))
    await chmod(rowPath, 0o400)
    await assert.rejects(finalized(), error => error.code === 1 && /row differs from the handoff digest/.test(error.stderr))
    assert.deepEqual(await readFile(join(root, "worker.lock")), originalClaim)
    await chmod(rowPath, 0o600)
    await writeFile(rowPath, originalRowBytes)
    await chmod(rowPath, 0o400)
    const closers = await Promise.allSettled([finalized(), finalized()])
    const closed = closers.filter(outcome => outcome.status === "fulfilled")
    assert.equal(closed.length, 2, JSON.stringify(closers))
    const summaries = closed.map(outcome => JSON.parse(outcome.value.stdout))
    const releases = summaries.filter(summary => summary.workerClaimReleased)
    assert.equal(releases.length, 1)
    assert.equal(summaries.filter(summary => summary.alreadyFinalized).length, 1)
    const closedSummary = releases[0]
    assert.equal(closedSummary.providerCalls, 0)
    await assert.rejects(readFile(join(root, "worker.lock")), { code: "ENOENT" })
    assert.deepEqual(await readFile(rowPath), originalRowBytes)
    assert.deepEqual(await readFile(join(root, "episode-handoffs", "2.json")), handoffBefore)
    const row = JSON.parse(originalRowBytes)
    assert.deepEqual(row.wireIds, [1, 2])
    assert.equal(row.tokens, 51)
    assert.equal(row.status, "ANSWERED")
    assert.equal(row.afterRevision, reopened.canonical.revision)
    assert.equal(row.result.hops[0].result.execution.trace.traceContent.sha256, resumed.prior.trace.sha256)
    assert.deepEqual(row.result.hops[1].result.execution.trace.traceContent, resumed.trace)
    assert.equal(row.beforeRevision + 2, row.afterRevision)
    assert.equal(received.length, 2)
    const next = order[index + 1]
    allowFollowup = true
    const followup = promisify(execFile)(process.execPath,
      ["--import", loopbackImport(""), cli, "worker", root, next.arm, next.caseId, next.label, next.mode], { timeout: 25000 })
    const continueNext = await Promise.race([nextRequest, followup.then(() => { throw new Error("Next worker stopped without reaching its live fixture request") })])
    const liveClaim = await readFile(join(root, "worker.lock"))
    assert.equal(JSON.parse(liveClaim).pid, followup.child.pid)
    assert.equal(JSON.parse(liveClaim).label, next.label)
    assert.equal(followup.child.exitCode, null)
    const late = JSON.parse((await finalized()).stdout)
    assert.equal(late.alreadyFinalized, true)
    assert.equal(late.workerClaimReleased, false)
    assert.deepEqual(await readFile(join(root, "worker.lock")), liveClaim)
    assert.equal(received.length, 3)
    continueNext()
    const afterNext = await followup
    const followed = JSON.parse(afterNext.stdout)
    const nextRow = JSON.parse(await readFile(join(root, "rows", `${next.label}.json`), "utf8"))
    assert.equal(followed.policyBefore, closedSummary.policyAfter)
    assert.deepEqual(nextRow.result.hops[1].result.execution.selection.policyKey, resumed.policyAfter)
    assert.deepEqual(nextRow.wireIds, [3, 4])
    assert.equal(received.length, 4)
    if (process.env.HSWM_WORKER_CRASH_EVIDENCE === "1") {
      console.log(JSON.stringify({ evidence: "EVIDENCE_ARCHIVED_EPISODE_FINALIZED", wireIds: row.wireIds,
        beforeRevision: row.beforeRevision, afterRevision: row.afterRevision, recoveredTokens: row.tokens,
        concurrentFinalizersSucceeded: releases.length, changedAssessmentRefused: true, workerClaimReleased: true,
        finalizationProviderCalls: 0, nextWireIds: nextRow.wireIds, nextUsedPolicy: nextRow.result.hops[1].result.execution.selection.policyKey,
        localHttpRequests: received.length, nextPolicyChainMatched: true,
        prePublicationSigkill: true, stagedRowReused: true, postPublicationSigkill: true,
        changedRowRefused: true, lateReplayPreservedLiveClaim: true, modelCalls: 0 }))
    }
    return
  }
  assert.equal(checked.status, "DISPATCH_OUTCOME_UNKNOWN")
  assert.equal(checked.observedTokens, 25)
  assert.equal(checked.completed.length, 1)
  assert.equal(checked.unresolved.ordinal, 2)
  assert.equal(checked.unresolved.requestSha256, sha256(received[1]))
  assert.deepEqual(checked.unresolved.episode, episode)
  assert.equal(checked.unresolved.reservedTokens, 20 + protocol.maxTokens)
  await assert.rejects(recover(), error => error.code === 1 && /No exact archived response/.test(error.stderr))
  await assert.rejects(promisify(execFile)(process.execPath, ["--import", storageOnly, cli, "replay-archived-hop", root, "2"], { timeout: 10000 }),
    error => error.code === 1 && /last settled response/.test(error.stderr))
  // A replay refusal may append its diagnostic, but cannot touch any wire files.
  assert.deepEqual((await inventory(root)).filter(item => !/^failure-/.test(item.path)), snapshot)
  await assert.rejects(promisify(execFile)(process.execPath, ["--import", storageOnly, cli, ...args], { timeout: 10000 }),
    error => error.code === 1 && /EEXIST/.test(error.stderr))
  assert.equal(received.length, 2)
  const watchedDirectories = ["wire", evidenceDispatchDirectory, "stores"]
  const beforeResume = await Promise.all(watchedDirectories.map(directory => inventory(join(root, directory))))
  const heldClaim = await readFile(join(root, "worker.lock"))
  const resume = () => promisify(execFile)(process.execPath,
    ["--import", storageOnly, cli, "resume-archived-episode", root, "1"], { timeout: 12000 })
  const accessPath = join(root, "access.json"), originalAccess = await readFile(accessPath)
  await writeFile(accessPath, JSON.stringify({ ...JSON.parse(originalAccess), revoked: true }))
  await assert.rejects(resume(), error => error.code === 1 && /expired or revoked/.test(error.stderr))
  await writeFile(accessPath, originalAccess)
  await assert.rejects(resume(), error => error.code === 1 && /last settled response/.test(error.stderr))
  assert.deepEqual(await Promise.all(watchedDirectories.map(directory => inventory(join(root, directory)))), beforeResume)
  assert.deepEqual(await readFile(join(root, "worker.lock")), heldClaim)
  assert.equal(received.length, 2)
  // Removing only the fixture's second legacy projection must not hide its durable intent.
  for (const part of ["tokens.json", "request.json", "request.body"]) await unlink(join(root, "wire", `2-${part}`))
  await assert.rejects(run(ledger(root, plan)), /Durable dispatch evidence differs/)
  const second = join(root, evidenceDispatchDirectory, "2-intent.json")
  const tampered = JSON.parse(await readFile(second, "utf8"))
  await chmod(second, 0o600)
  await writeFile(second, JSON.stringify({ ...tampered, bodySha256: "0".repeat(64) }))
  await chmod(second, 0o400)
  const tamperedSnapshot = await inventory(root)
  await assert.rejects(inspect(), error => error.code === 1 && /body does not match/.test(error.stderr))
  assert.deepEqual(await inventory(root), tamperedSnapshot)
  if (process.env.HSWM_WORKER_CRASH_EVIDENCE === "1") {
    console.log(JSON.stringify({ evidence: "EVIDENCE_WORKER_SIGKILL", signal: worker.signalCode, localHttpRequests: received.length,
      observedResponses: checked.completed.length, confirmedTokens: checked.observedTokens, unresolvedOrdinal: checked.unresolved.ordinal,
      unresolvedReservedTokens: checked.unresolved.reservedTokens, preservedPolicy: after.find(atom => atom.key.atomUid === "policy:root").key,
      readOnlyInspection: true, tamperRejected: true, retryRefused: true, intentRejectedWithLegacyProjectionMissing: true,
      continuationWithUnknownOutcomeRefused: true, continuationWithRevokedAccessRefused: true, modelCalls: 0 }))
  }
})

test("resumes the registered TRAIN schedule and seals evaluation inputs after a second interruption", { timeout: 390000 }, async t => {
  const { root, write } = await fixture(t, 0)
  for (const dir of ["rows", "attempts", "wire"]) await chmod(join(root, dir), 0o700)
  for (const dir of ["stores", evidenceDispatchDirectory]) await mkdir(join(root, dir), { mode: 0o700 })
  const cli = fileURLToPath(new URL("./run.mjs", import.meta.url))
  const pins = [cli, fileURLToPath(new URL("./check.mjs", import.meta.url)), fileURLToPath(new URL("./evidence-dispatch-journal.mjs", import.meta.url))]
  const expiresAt = new Date(Date.now() + 480000).toISOString()
  const model = "LOCAL_TRAIN_RESUME_FIXTURE"
  const plan = { ...controlledProtocol, cases, schedule: order, root, expiresAt, model, nodes: fixtureNodes(),
    dispatchJournal: evidenceDispatchContract,
    pins: await Promise.all(pins.map(async path => ({ path, sha256: sha256(await readFile(path)) }))) }
  await write("plan.json", plan)
  await write("access.json", { planSha256: sha256(await readFile(join(root, "plan.json"))), expiresAt,
    approvalBasis: "ISOLATED_LOCAL_TRAIN_RESUME_FIXTURE", revoked: false })
  const firstTrain = order.find(episode => episode.mode === "TRAIN")
  const wire = [], workerLock = join(root, "worker.lock"), checkpoint = join(root, "pre-evaluation.json")
  let announceFourth
  const fourth = new Promise(resolve => { announceFourth = resolve })
  const server = createServer((req, res) => {
    if (req.url !== "/v1/chat/completions") {
      res.writeHead(404).end()
      return
    }
    const chunks = []
    req.on("data", chunk => chunks.push(chunk))
    req.on("end", () => {
      wire.push(sha256(Buffer.concat(chunks)))
      const respond = () => {
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify({ usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
          choices: [{ message: { content: JSON.stringify({
            prediction: JSON.stringify({ action: "ABSTAIN", reason: "No sufficient activated source evidence." }),
            uncertainty: "isolated transport fixture",
          }) } }] }))
      }
      if (wire.length === 4) announceFourth(respond)
      else respond()
    })
  })
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  await once(server.listen(0, "127.0.0.1"), "listening")
  const port = server.address().port
  const preload = (crash = "", offline = false) => "data:text/javascript," + encodeURIComponent(`
    import fs from "node:fs/promises";
    import {syncBuiltinESMExports} from "node:module";
    const release=fs.unlink, publish=fs.link;
    fs.unlink=(path,...args)=>{
      if(${JSON.stringify(crash)}==="worker" && process.argv[2]==="worker" &&
          process.argv[6]===${JSON.stringify(firstTrain.label)} && path===${JSON.stringify(workerLock)})
        process.kill(process.pid,"SIGKILL");
      return release(path,...args);
    };
    fs.link=(from,to)=>{
      if(${JSON.stringify(crash)}==="checkpoint" && process.argv[2]==="resume-training" && to===${JSON.stringify(checkpoint)})
        process.kill(process.pid,"SIGKILL");
      return publish(from,to);
    };
    syncBuiltinESMExports();
    const native=globalThis.fetch;
    globalThis.fetch=(url,options)=>{
      if(${offline}) throw new Error("unexpected network");
      if(url==="http://127.0.0.1:18801/v1/models") return Promise.resolve(Response.json({data:[{id:${JSON.stringify(model)}}]}));
      if(url==="http://127.0.0.1:18801/tokenize") return Promise.resolve(Response.json({count:20,max_model_len:8192}));
      if(url==="http://127.0.0.1:18801/v1/chat/completions")
        return native("http://127.0.0.1:${port}/v1/chat/completions",options);
      throw new Error("unexpected network route");
    };
  `).replaceAll("'", "%27")
  const invoke = (command, { crash = "", offline = false, args = [], timeout = 230000 } = {}) =>
    promisify(execFile)(process.execPath, [cli, command, root, ...args], {
      env: { ...process.env, NODE_OPTIONS: "--import=" + preload(crash, offline) }, timeout, maxBuffer: 262144
    })

  await assert.rejects(invoke("train", { crash: "worker" }), error => error.code === 1 && /worker/.test(error.stderr))
  assert.equal(wire.length, 3)
  const prefix = await inventory(join(root, "rows"))
  assert.equal(prefix.length, 3)
  const originalLock = await readFile(workerLock)
  await assert.rejects(invoke("resume-training", { offline: true }),
    error => error.code === 1 && /unlocked, unfinished/.test(error.stderr))
  assert.deepEqual(await readFile(workerLock), originalLock)
  const repaired = JSON.parse((await invoke("finalize-archived-episode", { args: ["3"], offline: true })).stdout)
  assert.equal(repaired.workerClaimReleased, true)
  assert.equal(repaired.providerCalls, 0)
  assert.deepEqual(await inventory(join(root, "rows")), prefix)
  assert.deepEqual(await run(ledger(root, plan)), { calls: 3, tokens: 75 })
  const beforeResume = await inventory(join(root, "stores"))
  const firstTrainPath = join(root, "rows", firstTrain.label + ".json"), kept = await readFile(firstTrainPath), originalRow = JSON.parse(kept)
  await chmod(firstTrainPath, 0o600)
  await writeFile(firstTrainPath, JSON.stringify({ ...originalRow, tokens: originalRow.tokens + 1 }))
  await chmod(firstTrainPath, 0o400)
  await assert.rejects(invoke("resume-training", { offline: true }),
    error => error.code === 1 && /costs or native writes differ/.test(error.stderr))
  await chmod(firstTrainPath, 0o600)
  await writeFile(firstTrainPath, kept)
  await chmod(firstTrainPath, 0o400)
  assert.deepEqual(await inventory(join(root, "stores")), beforeResume)
  assert.equal(wire.length, 3)

  const pending = invoke("resume-training", { crash: "checkpoint" })
  // Observe the rejection even if it happens before the next provider request.
  const outcome = pending.then(result => ({ result }), error => ({ error }))
  const respond = await Promise.race([fourth, outcome.then(state => {
    throw new Error("TRAIN resumption ended before its next registered request: " + (state.error?.stderr ?? state.result?.stdout))
  })])
  try {
    await assert.rejects(invoke("resume-training", { offline: true, timeout: 18000 }),
      error => error.code === 1 && /Study coordinator gate unavailable or busy/.test(error.stderr))
    assert.equal(wire.length, 4)
  } finally { respond() }
  const interrupted = await outcome
  assert.equal(interrupted.error?.signal, "SIGKILL", interrupted.error?.stderr ?? interrupted.result?.stdout)
  assert.equal(wire.length, trainingEnd)
  assert.equal((await inventory(join(root, "rows"))).length, trainingEnd)
  await assert.rejects(readFile(checkpoint), { code: "ENOENT" })
  const nativeBeforePreparation = await inventory(join(root, "stores"))
  const ready = JSON.parse((await invoke("resume-training", { offline: true })).stdout)
  assert.deepEqual(ready, { status: "TRAIN_CHECKPOINT_READY", completedEpisodes: trainingEnd, resumedEpisodes: 0,
    calls: trainingEnd, tokens: 25 * trainingEnd })
  assert.deepEqual(await inventory(join(root, "stores")), nativeBeforePreparation)
  const pre = JSON.parse(await readFile(checkpoint))
  assert.equal(pre.entryContrast.rows.length, cases.filter(item => item.split === "test").length)
  assert.equal(pre.entryContrast.observationSha256, pre.matchedObservationContent.sha256)
  assert.ok(pre.copies.some(copy => copy.to === "restored" && copy.verification === "EXISTING_BYTE_INVENTORY"))
  const verified = await run(checkAuditPrefix(root))
  assert.equal(verified.length, trainingEnd)
  assert.deepEqual(verified.map(row => row.label), order.slice(0, trainingEnd).map(row => row.label))
  const published = await inventory(join(root, "rows"))
  for (const row of prefix) assert.deepEqual(published.find(current => current.path === row.path), row)
  for (const [index, hash] of wire.entries()) {
    assert.equal(sha256(await readFile(join(root, "wire", (index + 1) + "-request.body"))), hash)
  }
  assert.equal(wire.length, trainingEnd)
  if (process.env.HSWM_WORKER_CRASH_EVIDENCE === "1") console.log(JSON.stringify({
    evidence: "EVIDENCE_TRAIN_SCHEDULE_RESUMED", completedPrefix: prefix.length, resumedEpisodes: trainingEnd - prefix.length,
    calls: wire.length, tokens: ready.tokens, wRevisions: trainingEnd - order.findIndex(row => row.mode === "TRAIN"),
    prefixWireAndRowsPreserved: true, modifiedPrefixRefused: true, concurrentCoordinatorRefused: true,
    evaluationPublicationRecoveredWithoutTransport: true, evaluationEntryCases: pre.entryContrast.rows.length,
    auditCheckpointVerified: true, modelCalls: 0,
  }))
})
