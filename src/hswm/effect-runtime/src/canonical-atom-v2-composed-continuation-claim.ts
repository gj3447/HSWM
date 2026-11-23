import { resolve, join } from "node:path"
import { Effect, Either, Schema } from "effect"
import { CanonicalAtomV2ContentSchema } from "./canonical-atom-v2-schema.js"
import { HSWM_COMPOSED_PROGRAM_FAILURE_MEDIA_TYPE, type ComposedContinuationClaim } from "./canonical-atom-v2-semantic-program-runtime.js"
import { SemanticProgramError } from "./canonical-atom-v2-semantic-program.js"
import { PosixFileSystem } from "./effect-posix-filesystem.js"

const operation = "composed-continuation-claim"
const refused = (detail: string) => new SemanticProgramError({ code: "COMPOSITION_CONTINUATION_REFUSED", detail })

/** Use the same private host directory for every process continuing this artifact. */
export const makeFileComposedContinuationClaim = (directory: string) => Effect.gen(function* () {
  const fs = yield* PosixFileSystem
  const path = resolve(directory)
  const initial = yield* fs.identity(path, operation)
  const physical = yield* fs.realpath(path, operation)
  if (initial.kind !== "DIRECTORY" || (initial.mode & 0o077) !== 0)
    return yield* Effect.fail(refused("Expected an existing private continuation claim directory"))
  const recheck = () => Effect.gen(function* () {
    const current = yield* fs.identity(physical, operation)
    if (current.kind !== "DIRECTORY" || current.device !== initial.device || current.inode !== initial.inode ||
      (current.mode & 0o077) !== 0) return yield* Effect.fail(refused("Continuation claim directory identity changed"))
  })
  yield* recheck()
  const claim: ComposedContinuationClaim = ({ scopeSha256, receipt }) => Effect.gen(function* () {
    const content = yield* Schema.decodeUnknown(CanonicalAtomV2ContentSchema)(receipt, { onExcessProperty: "error" })
    if (typeof scopeSha256 !== "string" || !/^[a-f0-9]{64}$/.test(scopeSha256) || content.mediaType !== HSWM_COMPOSED_PROGRAM_FAILURE_MEDIA_TYPE)
      return yield* Effect.fail(refused("Expected a scoped composition failure descriptor"))
    const marker = join(physical, `${content.sha256}.json`)
    const bytes = new TextEncoder().encode(JSON.stringify({ contract: "hswm-composed-continuation-claim/v1", scopeSha256, receipt: content }))
    yield* recheck()
    const saved = yield* Effect.either(fs.writeExclusive(marker, bytes, { mode: 0o600, finalMode: 0o400, sync: true, operation }))
    if (Either.isLeft(saved)) {
      if (saved.left.code === "EEXIST") return false
      return yield* Effect.fail(saved.left)
    }
    yield* fs.syncDirectory(physical, operation)
    const stored = yield* fs.readRegularBounded(marker, {
      minimumBytes: bytes.length, maximumBytes: bytes.length, requiredMode: 0o400, operation
    })
    yield* recheck()
    if (!bytes.every((byte, index) => byte === stored.bytes[index])) return yield* Effect.fail(refused("Stored continuation claim differs"))
    return true
  })
  return claim
})
