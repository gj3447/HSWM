/** Durable GET reservations within a caller-selected private POSIX scope. */
import { randomUUID } from "node:crypto"
import { dirname, isAbsolute, join } from "node:path"
import { Effect, Schema } from "effect"
import { refuse } from "./effect-process-main.js"
import { PosixFileSystem } from "./effect-posix-filesystem.js"
import { contextHash } from "./semantic-context-domain.js"
import { kgSha256 } from "./native-kg-bundle-domain.js"
import type { WorkspacePeerFile } from "./workspace-peer-read.js"

const operation = "workspace-peer-budget"
const contract = "hswm-workspace-peer-budget/v1"
const registrationFile = "budget.json"
const maximumRegistrationBytes = 1048576
const maximumRecordBytes = 4096
const pin = Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/))
const positive = Schema.Number.pipe(Schema.int(), Schema.filter(value => Number.isSafeInteger(value) && value > 0))
const registration = Schema.Struct({ contract: Schema.Literal(contract), scopeSha256: pin,
  maximumReadBytes: positive, maximumRequests: positive,
  files: Schema.Array(Schema.Struct({ fileSha256: pin, byteLength: positive })).pipe(Schema.minItems(1)) })
const record = Schema.Struct({ contract: Schema.Literal(contract), budgetSha256: pin, number: positive,
  previousSha256: Schema.NullOr(pin), fileSha256: pin, byteLength: positive })
const encoder = new TextEncoder()
const encode = (value: unknown) => encoder.encode(JSON.stringify(value))
const decode = (bytes: Uint8Array) => Effect.try({
  try: () => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown,
  catch: () => refuse("Invalid JSON in the workspace peer budget")
})
const parseRegistration = (raw: unknown) => Schema.decodeUnknownEither(registration)(raw, { onExcessProperty: "error" }).pipe(
  Effect.mapError(() => refuse("Invalid workspace peer budget registration")),
  Effect.flatMap(value => new Set(value.files.map(file => file.fileSha256)).size !== value.files.length ||
    encode(value).byteLength > maximumRegistrationBytes
    ? Effect.fail(refuse("Repeated files or oversized workspace peer budget registration"))
    : Effect.succeed(value)))

export const workspacePeerFilePin = (file: WorkspacePeerFile) =>
  contextHash(["hswm-workspace-peer-file/v1", file.path, file.url, file.sha256, file.byteLength])

/** Set up a new scope once. Restart uses the existing immutable registration. */
export const createWorkspacePeerBudget = (directory: string, raw: unknown) => Effect.gen(function* () {
  if (!isAbsolute(directory)) return yield* Effect.fail(refuse("Workspace budget directory must be absolute"))
  const registered = yield* parseRegistration(raw)
  const fs = yield* PosixFileSystem
  yield* fs.makeDirectory(directory, { mode: 0o700, operation })
  yield* fs.writeExclusive(join(directory, registrationFile), encode(registered), { mode: 0o600, finalMode: 0o400, sync: true, operation })
  yield* fs.syncDirectory(directory, operation)
  yield* fs.syncDirectory(dirname(directory), operation)
})

export const openWorkspacePeerBudget = (directory: string, raw: unknown) => Effect.gen(function* () {
  if (!isAbsolute(directory)) return yield* Effect.fail(refuse("Workspace budget directory must be absolute"))
  const expected = yield* parseRegistration(raw)
  const fs = yield* PosixFileSystem
  const root = yield* fs.realpath(directory, operation)
  const identity = yield* fs.identity(directory, operation)
  if (identity.kind !== "DIRECTORY" || identity.mode !== 0o700) {
    return yield* Effect.fail(refuse("Workspace peer budget requires a private plain directory"))
  }
  const recheck = () => Effect.gen(function* () {
    const actual = yield* fs.identity(root, operation)
    if (actual.kind !== "DIRECTORY" || actual.mode !== 0o700 ||
        actual.device !== identity.device || actual.inode !== identity.inode) {
      return yield* Effect.fail(refuse("Workspace peer budget directory identity changed"))
    }
  })
  const read = (name: string, maximumBytes: number) => fs.readRegularBounded(join(root, name), {
    minimumBytes: 1, maximumBytes, requiredMode: 0o400, operation
  })
  const budgetSha256 = kgSha256(encode(expected))
  const files = new Map(expected.files.map(file => [file.fileSha256, file.byteLength]))
  const inspect = () => Effect.gen(function* () {
    yield* recheck()
    const stored = yield* read(registrationFile, maximumRegistrationBytes)
    if (kgSha256(stored.bytes) !== budgetSha256) return yield* Effect.fail(refuse("Workspace peer budget registration changed"))
    const slots = []
    for (const entry of yield* fs.listDirectory(root, operation)) {
      if (entry.name === registrationFile) continue
      if (entry.kind === "FILE" && /^\.pending-[a-f0-9-]{36}$/.test(entry.name)) continue
      const named = /^([1-9]\d*)\.json$/.exec(entry.name)
      if (entry.kind !== "FILE" || !named) return yield* Effect.fail(refuse("Unexpected workspace peer budget file"))
      slots.push(Number(named[1]))
    }
    slots.sort((a, b) => a - b)
    if (slots.length > expected.maximumRequests || slots.some((slot, index) => slot !== index + 1)) {
      return yield* Effect.fail(refuse("Workspace peer reservation slots are incomplete or over budget"))
    }
    let previousSha256: string | null = null
    let bytes = 0
    for (const number of slots) {
      const rawRecord = yield* read(`${number}.json`, maximumRecordBytes)
      const entry = yield* Schema.decodeUnknownEither(record)(yield* decode(rawRecord.bytes), { onExcessProperty: "error" }).pipe(
        Effect.mapError(() => refuse("Invalid workspace peer reservation record")))
      if (entry.budgetSha256 !== budgetSha256 || entry.previousSha256 !== previousSha256 ||
          entry.number !== number || files.get(entry.fileSha256) !== entry.byteLength ||
          entry.byteLength > expected.maximumReadBytes - bytes) {
        return yield* Effect.fail(refuse("Workspace peer reservation does not match its scope, predecessor or budget"))
      }
      bytes += entry.byteLength
      previousSha256 = kgSha256(rawRecord.bytes)
    }
    yield* recheck()
    return { requests: slots.length, bytes, previousSha256,
      remainingRequests: expected.maximumRequests - slots.length, remainingBytes: expected.maximumReadBytes - bytes }
  })
  yield* inspect()

  const reserve = (file: WorkspacePeerFile) => Effect.gen(function* () {
    const fileSha256 = workspacePeerFilePin(file)
    const byteLength = files.get(fileSha256)
    if (byteLength === undefined) return yield* Effect.fail(refuse("Workspace peer file is outside the registered budget"))
    const prior = yield* inspect()
    if (prior.remainingRequests < 1 || byteLength > prior.remainingBytes) {
      return yield* Effect.fail(refuse("Stored workspace peer read budget is exhausted"))
    }
    const number = prior.requests + 1
    const slot = `${number}.json`
    const bytes = encode({ contract, budgetSha256, number, previousSha256: prior.previousSha256, fileSha256, byteLength })
    yield* Effect.acquireUseRelease(Effect.sync(() => join(root, ".pending-" + randomUUID())), staged => Effect.gen(function* () {
      yield* fs.writeExclusive(staged, bytes, { mode: 0o600, finalMode: 0o400, sync: true, operation })
      yield* recheck()
      yield* fs.linkNoReplace(staged, join(root, slot), operation).pipe(Effect.mapError(error =>
        error.code === "EEXIST" ? refuse("Workspace peer budget advanced concurrently; reopen before continuing") : error))
      yield* fs.syncDirectory(root, operation)
      const published = yield* read(slot, maximumRecordBytes)
      yield* recheck()
      if (kgSha256(published.bytes) !== kgSha256(bytes)) return yield* Effect.fail(refuse("Workspace peer reservation readback differs"))
    }), path => fs.unlinkIfPresent(path, operation).pipe(Effect.ignore))
  })
  return { inspect, reserve }
})
