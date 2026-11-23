import { randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { link, open, unlink } from "node:fs/promises"
import { join } from "node:path"

const maximumRecordBytes = 2097152

export async function syncDirectory(directory) {
  const handle = await open(directory, "r")
  try { await handle.sync() } finally { await handle.close() }
}

export async function publishCompletionBytes(directory, name, bytes, finalMode = 0o400) {
  const staged = join(directory, `.pending-${randomUUID()}`)
  const handle = await open(staged, "wx", 0o600)
  try {
    try {
      await handle.writeFile(bytes)
      await handle.chmod(finalMode)
      await handle.sync()
    } finally { await handle.close() }
    await link(staged, join(directory, name))
    await syncDirectory(directory)
  } finally { await unlink(staged) }
}

export const publishCompletionRecord = (directory, name, record) =>
  publishCompletionBytes(directory, name, JSON.stringify(record))

export async function readCompletionRecord(path) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const { size, mode } = await handle.stat()
    if (size <= 0 || size > maximumRecordBytes || (mode & 0o777) !== 0o400) {
      throw new Error("Completion record has invalid size or mode")
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await handle.readFile()))
  } finally { await handle.close() }
}
