/** Explicit, revision-pinned traversal over the existing read-only navigation port. */
import { Effect } from "effect"
import { refuse } from "./effect-process-main.js"
import { boundedWorkspaceNavigationReply, observeWorkspaceNavigation } from "./workspace-navigation-runtime.js"
import type { WorkspaceManifest } from "./workspace-manifest-domain.js"

export const workspaceRouteMaximumHops = 16
export const workspaceRouteMaximumReadBytes = 16 * 1024 * 1024

export const runWorkspaceRoute = <E, R>(input: {
  readonly entryId: string
  readonly expectedSha256: string
  readonly hops: readonly string[]
  readonly finalUid: string | undefined
  readonly hopLimit: number
  readonly limit: number
  readonly maximumBytes: number
  readonly maximumReadBytes: number
  readonly manifest: WorkspaceManifest
  readonly read: (path: string, maximumBytes?: number) => Effect.Effect<Uint8Array, E, R>
  readonly revalidateRead?: (path: string) => Effect.Effect<void, E, R>
}) => Effect.gen(function* () {
  if (!/^[a-f0-9]{64}$/.test(input.expectedSha256) ||
      input.hops.length > workspaceRouteMaximumHops || (input.hops.length === 0 && input.finalUid === undefined) ||
      [...input.hops, ...(input.finalUid === undefined ? [] : [input.finalUid])]
        .some(uid => typeof uid !== "string" || !uid || uid.length > 512) ||
      !Number.isSafeInteger(input.hopLimit) || input.hopLimit < 1 || input.hopLimit > workspaceRouteMaximumHops ||
      !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 50 ||
      !Number.isSafeInteger(input.maximumBytes) || input.maximumBytes < 1024 || input.maximumBytes > 1048576 ||
      !Number.isSafeInteger(input.maximumReadBytes) || input.maximumReadBytes < 1 ||
      input.maximumReadBytes > workspaceRouteMaximumReadBytes) {
    return yield* Effect.fail(refuse("invalid route pins, steps or read budget"))
  }
  const cached = new Map<string, Uint8Array>()
  let readBytes = 0, reusedReads = 0
  const reads: Array<{ readonly path: string; readonly bytes: number }> = []
  const read = (path: string, maximumBytes = workspaceRouteMaximumReadBytes) => Effect.gen(function* () {
    const saved = cached.get(path)
    if (saved !== undefined) {
      if (input.revalidateRead) yield* input.revalidateRead(path)
      if (saved.byteLength > maximumBytes) return yield* Effect.fail(refuse("reused file exceeds its requested byte limit"))
      reusedReads++
      return saved
    }
    const remaining = Math.min(maximumBytes, input.maximumReadBytes - readBytes)
    if (remaining < 1) return yield* Effect.fail(refuse("route read budget exhausted before the next file"))
    const data = yield* input.read(path, remaining)
    if (data.byteLength > remaining) return yield* Effect.fail(refuse("route reader exceeded its byte limit"))
    const copy = Uint8Array.from(data)
    cached.set(path, copy)
    reads.push({ path, bytes: copy.byteLength })
    readBytes += copy.byteLength
    return copy
  })
  const options = { offset: 0, limit: input.limit, maximumBytes: input.maximumBytes, manifest: input.manifest, read }
  const start = { entry: input.entryId, sha256: input.expectedSha256 }
  let cursor: { readonly entry: string; readonly sha256: string; readonly uid?: string } = start
  const traversed = []
  for (const uid of input.hops.slice(0, input.hopLimit)) {
    const result = yield* observeWorkspaceNavigation({ ...options, command: "follow", entryId: cursor.entry,
      expectedSha256: cursor.sha256, uid })
    if (!("hop" in result)) return yield* Effect.fail(refuse("route did not resolve the pinned anchor"))
    traversed.push({ hop: result.hop, neighborhood: result.neighborhood })
    cursor = result.next
  }
  const remainingHops = input.hops.slice(traversed.length)
  const source = remainingHops.length === 0 && input.finalUid !== undefined
    ? yield* observeWorkspaceNavigation({ ...options, command: "read", entryId: cursor.entry,
      expectedSha256: cursor.sha256, uid: input.finalUid })
    : null
  if (input.revalidateRead) {
    for (const { path } of reads) yield* input.revalidateRead(path)
  }
  return yield* boundedWorkspaceNavigationReply({
    schema_version: "hswm-workspace-route/v1", scope: "READ_ONLY_SOURCE_SCOPED_NAVIGATION",
    start, traversed, next: cursor, remainingHops, complete: remainingHops.length === 0, source,
    reads: { physicalReads: reads, bytes: readBytes, reusedReads, maximumBytes: input.maximumReadBytes },
  }, input.maximumBytes)
})
