#!/usr/bin/env node
/** Check every frozen graph before a live comparison can use the model. */
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { lstat, open, readdir, realpath } from "node:fs/promises"
import { Socket } from "node:net"
import { basename, dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"

const require = (condition, detail) => { if (!condition) throw new Error(detail) }
const digest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value)
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex")
const execute = promisify(execFile)

export function nativeBatchReader(native, inStore, stateHash, Effect) {
  return directory => Effect.runPromise(inStore(native, directory, runtime => runtime.snapshot.pipe(
    Effect.map(snapshot => ({
      stateSha256: stateHash(native, snapshot),
      journalHeadSha256: snapshot.journalHead.sha256,
      stateRevision: snapshot.canonical.revision,
      atoms: snapshot.canonical.atoms.length
    }))
  ), true))
}

export async function auditFrozenRoutingBatches(directory, design, readBatch) {
  const batches = design.rehearsal.batches
  const cases = design.study.plan.cases.length
  require((await lstat(directory)).isDirectory() && Array.isArray(batches) && batches.length > 0,
    "Expected the plain frozen comparison directory and its sealed batches")
  let offset = 0
  const expected = []
  for (const batch of batches) {
    require(batch.start === offset && Number.isSafeInteger(batch.cases) && batch.cases > 0 &&
      offset + batch.cases <= cases && digest(batch.stateSha256), "Frozen batch order or size differs from the sealed cohort")
    expected.push(`batch-${batch.start}`)
    offset += batch.cases
  }
  require(offset === cases, "Frozen batches do not cover the sealed cohort")
  const inventory = await readdir(directory, { withFileTypes: true })
  require(inventory.every(item => item.isDirectory()) &&
    JSON.stringify(inventory.map(item => item.name).sort()) === JSON.stringify(expected.toSorted()),
  "Frozen batch directory inventory differs from the sealed cohort")
  const verified = []
  for (const [index, batch] of batches.entries()) {
    const loaded = await readBatch(join(directory, expected[index])).catch(error => {
      throw new Error(`Cannot verify frozen comparison batch ${batch.start}: ${error.detail ?? error.message ?? String(error)}`)
    })
    const { result, reads } = loaded
    require(result?.stateSha256 === batch.stateSha256 && digest(result.journalHeadSha256) &&
      Number.isSafeInteger(result.stateRevision) && result.stateRevision > 0 &&
      Number.isSafeInteger(result.atoms) && result.atoms > 0 && reads?.nativeSubmissions === 0,
    `Frozen comparison batch ${batch.start} differs from the sealed native state or used writes`)
    verified.push({ start: batch.start, cases: batch.cases, ...result })
  }
  return { status: "ALL_FROZEN_COMPARISON_BATCHES_VERIFIED", cases, batches: verified,
    atoms: verified.reduce((sum, row) => sum + row.atoms, 0), nativeSubmissions: 0 }
}

export async function sealedFile(path, maximum = 2097152) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    require(stat.isFile() && stat.size > 0 && stat.size <= maximum, "Invalid bounded comparison artifact")
    const bytes = await handle.readFile()
    require(stat.size === bytes.length, "Comparison artifact changed while reading")
    return bytes
  } finally { await handle.close() }
}

const noNetwork = "data:text/javascript," + encodeURIComponent(
  "import {Socket} from 'node:net'; const deny=()=>{throw new Error('Network disabled for frozen audit')}; globalThis.fetch=deny; Socket.prototype.connect=deny")

/** Read an existing preparation through its original pinned inspection entry. */
export async function inspectPinnedPrepared(input, expectedPlanSha256) {
  require(digest(expectedPlanSha256), "Supply the trusted prepared plan SHA-256")
  const root = await realpath(input)
  require(root === resolve(input) && basename(dirname(root)) === "artifacts", "Expected a physical managed artifact child")
  const planPath = join(root, "plan.json"), sealedPath = join(root, "design.json")
  const planBytes = await sealedFile(planPath)
  require(sha256(planBytes) === expectedPlanSha256, "Prepared plan differs from the trusted digest")
  const plan = JSON.parse(planBytes)
  require(plan.root === root && Array.isArray(plan.pins), "Prepared plan root or closure is invalid")
  const cliSuffix = "/_research/completion_evidence_learning_v1/routing-shared-judgment-comparison-cli.mjs"
  const cliPins = plan.pins.filter(pin => typeof pin.path === "string" && pin.path.endsWith(cliSuffix))
  require(cliPins.length === 1, "Could not identify the original registered comparison entry")
  const cli = cliPins[0].path
  const workspace = cli.slice(0, -cliSuffix.length)
  const qualityPath = join(dirname(cli), "quality-native.mjs")
  const effectPath = join(workspace, "src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js")
  for (const path of [cli, qualityPath, effectPath]) {
    const pin = plan.pins.find(row => row.path === path)
    require(pin && sha256(await sealedFile(path)) === pin.sha256, "Pinned audit implementation changed")
  }
  const sealed = await sealedFile(sealedPath)
  require(sha256(sealed) === plan.designSha256, "Frozen design differs from its binding")
  const accessPath = join(root, "access.json")
  const access = await sealedFile(accessPath, 16384)
  require(JSON.parse(access).planSha256 === expectedPlanSha256, "Scope does not bind the prepared plan")
  const invoke = async (command, timeout = 110000) => {
    require(command === "inspect" || command === "check", "Pinned audit may only invoke read-only commands")
    const { stdout } = await execute(process.execPath, ["--import", noNetwork, cli, command, root], {
      cwd: workspace, timeout, maxBuffer: 2097152
    })
    return JSON.parse(stdout)
  }
  const baseline = await invoke("inspect")
  require(baseline.planSha256 === expectedPlanSha256 && baseline.modelCalls === 0, "Pinned inspection did not verify the expected plan")
  return { root, workspace, qualityPath, effectPath, plan, planBytes, sealed, access, baseline, invoke }
}

async function auditPreparedRoot(input, expectedPlanSha256) {
  const { root, workspace, qualityPath, effectPath, plan, planBytes, sealed, access, baseline } =
    await inspectPinnedPrepared(input, expectedPlanSha256)
  process.chdir(workspace)
  const deny = () => { throw new Error("Network disabled for frozen audit") }
  globalThis.fetch = deny
  Socket.prototype.connect = deny
  const [quality, { Effect }] = await Promise.all([qualityPath, effectPath].map(path => import(pathToFileURL(path).href)))
  const native = await Effect.runPromise(quality.runtime())
  const audit = await auditFrozenRoutingBatches(join(root, "frozen"), JSON.parse(sealed),
    nativeBatchReader(native, quality.inStore, quality.stateHash, Effect))
  const unchanged = [await sealedFile(join(root, "plan.json")), await sealedFile(join(root, "design.json"))]
  require(unchanged[0].equals(planBytes) && unchanged[1].equals(sealed), "Prepared plan or design changed during the audit")
  return { ...audit, planSha256: expectedPlanSha256, designSha256: plan.designSha256, pins: plan.pins.length,
    ledgerStatus: baseline.status, observedResponses: baseline.responses,
    accessUnchanged: (await sealedFile(join(root, "access.json"), 16384)).equals(access), modelCalls: 0 }
}

if (import.meta.main) {
  try {
    const [root, expected, ...extra] = process.argv.slice(2)
    require(root && expected && extra.length === 0, "Usage: routing-frozen-batch-audit.mjs ROOT EXPECTED_PLAN_SHA256")
    process.stdout.write(JSON.stringify(await auditPreparedRoot(root, expected)) + "\n")
  } catch (error) {
    process.stderr.write((error?.detail ?? error?.message ?? String(error)) + "\n")
    process.exitCode = 1
  }
}
