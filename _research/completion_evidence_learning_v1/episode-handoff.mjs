/** Serialize completion claim release on the study host, including resumed finalizers. */
import { spawn } from "node:child_process"
import { once } from "node:events"
import { constants } from "node:fs"
import { link, lstat, mkdir, open } from "node:fs/promises"
import { join } from "node:path"
import { publishCompletionRecord, readCompletionRecord, syncDirectory } from "./completion-immutable-record.mjs"

export const episodeHandoffContract = "hswm-evidence-episode-handoff/v1"
const privateDirectory = info => info.isDirectory() && (info.mode & 0o077) === 0
const directoryFor = root => join(root, "episode-handoffs")
const require = (ok, detail) => { if (!ok) throw new Error(detail) }

export const openEpisodeHandoffGate = root => openGate(root, ".episode-handoff.guard", "Episode handoff")
export const openStudyCoordinatorGate = root => openGate(root, ".study-coordinator.guard", "Study coordinator")

async function openGate(root, name, description) {
  const path = join(root, name)
  const handle = await open(path, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600)
  try {
    const initial = await handle.stat()
    require(initial.isFile() && (initial.mode & 0o777) === 0o600, `${description} gate must be private`)
    // flock(2) holds the open file description. The helper exits, and this
    // descriptor keeps the lock until release or process termination.
    const helper = spawn("flock", ["-x", "-w", "12", "3"], { stdio: ["ignore", "ignore", "ignore", handle.fd] })
    const [status, signal] = await once(helper, "exit")
    require(status === 0 && signal === null, `${description} gate unavailable or busy`)
    const present = await lstat(path)
    require(present.isFile() && present.dev === initial.dev && present.ino === initial.ino,
      `${description} gate identity changed`)
    return handle
  } catch (error) {
    await handle.close()
    throw error
  }
}

async function prepareHandoffDirectory(root) {
  const directory = directoryFor(root)
  await mkdir(directory, { mode: 0o700, recursive: true })
  require(privateDirectory(await lstat(directory)), "Episode handoffs require a private directory")
  await syncDirectory(root)
  return directory
}

export async function publishEpisodeHandoff(root, record) {
  const directory = await prepareHandoffDirectory(root)
  await publishCompletionRecord(directory, `${record.ordinal}.json`, record)
}

export async function readEpisodeHandoff(root, ordinal) {
  const directory = directoryFor(root)
  try {
    require(privateDirectory(await lstat(directory)), "Episode handoffs require a private directory")
    return await readCompletionRecord(join(directory, `${ordinal}.json`))
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

async function readEpisodeBytes(path) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    .catch(error => { if (error.code === "ENOENT") return null; throw error })
  if (handle === null) return null
  try {
    const info = await handle.stat()
    require(info.isFile() && (info.mode & 0o777) === 0o400 && info.size > 0 && info.size <= 8388608,
      "Invalid immutable recovered episode row")
    const bytes = await handle.readFile()
    require(bytes.byteLength === info.size, "Recovered episode row changed while reading")
    return bytes
  } finally { await handle.close() }
}

export const readPublishedEpisode = (root, label) => readEpisodeBytes(join(root, "rows", `${label}.json`))

const stagedRowName = (ordinal, origin) => `${ordinal}${origin === "WORKER" ? "-worker" : ""}-row.json`

export async function readWorkerHandoffRow(root, ordinal) {
  const directory = directoryFor(root)
  try {
    require(privateDirectory(await lstat(directory)), "Episode handoffs require a private directory")
    return await readEpisodeBytes(join(directory, stagedRowName(ordinal, "WORKER")))
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

async function stageHandoffRow(directory, name, row, expected) {
  require(expected.byteLength > 0 && expected.byteLength <= 8388608, "Episode row exceeds the handoff limit")
  const path = join(directory, name)
  let staged = await readEpisodeBytes(path)
  if (staged === null) {
    await publishCompletionRecord(directory, name, row)
    staged = await readEpisodeBytes(path)
  }
  require(staged !== null && staged.equals(expected), "Staged episode row differs from the verified handoff")
  await syncDirectory(directory)
  return path
}

export async function stageWorkerHandoffRow(root, ordinal, row, expected) {
  const directory = await prepareHandoffDirectory(root)
  await stageHandoffRow(directory, stagedRowName(ordinal, "WORKER"), row, expected)
}

export async function publishHandoffRow(root, ordinal, label, row, expected, origin) {
  const staging = directoryFor(root), rows = join(root, "rows")
  require(privateDirectory(await lstat(staging)) && (await lstat(rows)).isDirectory(), "Invalid episode row publication directories")
  const stored = await stageHandoffRow(staging, stagedRowName(ordinal, origin), row, expected)
  // Only the complete row is linked into rows. A killed publisher cannot
  // leave an unregistered staging filename in the worker's episode prefix.
  await link(stored, join(rows, `${label}.json`))
  await syncDirectory(rows)
}
