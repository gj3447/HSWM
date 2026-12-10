/** Effect shell for explicit, bounded navigation through existing native KG bundles. */
import { Effect, Either } from "effect"
import { refuse, type ProcessReply } from "./effect-process-main.js"
import { decodeKgBundleSource, kgSha256, type KgBundle } from "./native-kg-bundle-domain.js"
import { workspaceNeighborhood, workspaceNodeSource } from "./workspace-navigation-domain.js"
import { workspaceSource, type WorkspaceSourceRef, type WorkspaceEntry, type WorkspaceManifest } from "./workspace-manifest-domain.js"

/** Both navigation and execution consume the same complete, hash-bound source. */
export const readWorkspaceNodeSource = <E, R>(
  bundle: KgBundle, uid: string, read: (path: string) => Effect.Effect<Uint8Array, E, R>,
) => Effect.gen(function* () {
  const source = workspaceNodeSource(bundle, uid)
  if (Either.isLeft(source)) return yield* Effect.fail(refuse(source.left.message))
  const bytes = yield* read(source.right.path)
  if (kgSha256(bytes) !== source.right.sha256)
    return yield* Effect.fail(refuse("source digest mismatch; preserve historical pins and select the intended revision"))
  return { source: source.right, bytes }
})

type Reader<E, R> = (path: string, maximumBytes?: number) => Effect.Effect<Uint8Array, E, R>

const readBundle = <E, R>(selected: WorkspaceSourceRef, expected: string | undefined, read: Reader<E, R>) =>
  Effect.gen(function* () {
    if (expected !== undefined && selected.sha256 !== undefined && expected !== selected.sha256)
      return yield* Effect.fail(refuse("requested digest differs from manifest source pin"))
    const pin = expected ?? selected.sha256
    const rawBytes = yield* read(selected.bundle)
    const decoded = yield* decodeKgBundleSource({ sourceId: selected.id, rawBytes, ...(pin === undefined ? {} : { sha256: pin }) })
      .pipe(Either.mapLeft(error => refuse(error.detail)))
    return { ...decoded, rawBytes }
  })

/** Resolve a declared anchor against the exact destination source and typed node. */
export const resolveWorkspaceAnchor = <E, R>(manifest: WorkspaceManifest, entry: WorkspaceEntry, bundle: KgBundle,
  uid: string, read: Reader<E, R>) => Effect.gen(function* () {
  const anchor = bundle.anchors.find(candidate => candidate.uid === uid)
  const route = entry.anchor_routes?.find(candidate => candidate.uid === uid)
  if (!anchor || !route) return yield* Effect.fail(refuse("follow requires an explicit route for this bundle's external anchor"))
  const targetEntry = manifest.entries.find(candidate => candidate.id === route.entry)
  const selected = targetEntry && workspaceSource(targetEntry, route.source)
  if (!targetEntry || !selected || targetEntry.projection_profile === "SOURCE_ONLY")
    return yield* Effect.fail(refuse("anchor target is unavailable for native navigation"))
  const target = yield* readBundle(selected, route.sha256, read)
  const node = target.bundle.nodes.find(candidate => candidate.uid === uid)
  if (!node || !anchor.required_labels.every(label => node.labels.includes(label)))
    return yield* Effect.fail(refuse("anchor target UID or required labels do not match; no inferred identity merge"))
  return { targetEntry, selected, target, node }
})

export const runWorkspaceNavigation = <E, R>(input: {
  readonly command: "navigate" | "follow" | "read"
  readonly entryId: string
  readonly sourceId?: string | undefined
  readonly uid: string | undefined
  readonly expectedSha256: string | undefined
  readonly offset: number
  readonly limit: number
  readonly maximumBytes: number
  readonly manifest: WorkspaceManifest
  readonly read: (path: string, maximumBytes?: number) => Effect.Effect<Uint8Array, E, R>
}) => Effect.gen(function* () {
  const entry = input.manifest.entries.find(entry => entry.id === input.entryId)
  if (!entry) return yield* Effect.fail(refuse("unknown workspace ID; use status"))
  if (entry.projection_profile === "SOURCE_ONLY")
    return yield* Effect.fail(refuse("source-only historical bundles retain show/bindings; native navigation is unavailable"))
  const selected = workspaceSource(entry, input.sourceId)
  if (!selected) return yield* Effect.fail(refuse("unknown source ID for this workspace entry"))
  const current = yield* readBundle(selected, input.expectedSha256, input.read)
  const uid = input.uid ?? current.bundle.bundle_uid
  const base = {
    schema_version: "hswm-workspace-navigation/v1",
    scope: "READ_ONLY_SOURCE_SCOPED_NAVIGATION",
    claim_ceiling: "CONTENT_NAVIGATION_NOT_CANONICAL_EXECUTION_OR_LEARNING",
    entry: entry.id,
    bundle: selected.bundle,
    ...(selected.id === entry.id ? {} : { sourceId: selected.id }),
    bundleSha256: current.sha256,
  }
  const boundedReply = (value: unknown): Effect.Effect<ProcessReply, ReturnType<typeof refuse>> => {
    const stdout = `${JSON.stringify(value, null, 2)}\n`
    return new TextEncoder().encode(stdout).byteLength > input.maximumBytes
      ? Effect.fail(refuse("navigation output exceeds --max-bytes; reduce --limit or explicitly increase the budget; no partial source returned"))
      : Effect.succeed({ stdout, exitCode: 0 })
  }
  if (input.command === "read") {
    const { source, bytes } = yield* readWorkspaceNodeSource(current.bundle, uid, path => input.read(path, input.maximumBytes))
    const text = yield* Effect.try({
      try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      catch: () => refuse("bound source is not UTF-8 text"),
    })
    return yield* boundedReply({ ...base, source, byteLength: bytes.byteLength,
      complete: true, selection: "COMPLETE_BOUND_SOURCE", text })
  }
  if (input.command === "follow") {
    const { targetEntry, selected: destination, target } = yield* resolveWorkspaceAnchor(input.manifest, entry, current.bundle, uid, input.read)
    const targetSource = destination.id === targetEntry.id ? {} : { source: destination.id }
    const neighborhood = workspaceNeighborhood(target.bundle, targetEntry, uid, input.offset, input.limit)
    if (Either.isLeft(neighborhood)) return yield* Effect.fail(refuse(neighborhood.left.message))
    return yield* boundedReply({ ...base,
      hop: { from: entry.id, to: targetEntry.id, uid, targetBundle: destination.bundle, targetSha256: target.sha256, ...targetSource },
      next: { entry: targetEntry.id, uid, sha256: target.sha256, ...targetSource },
      neighborhood: neighborhood.right,
      interpretation: "Explicit source-bound reference; edge status and node authority remain separate. Following grants no execution permission.",
    })
  }
  const neighborhood = workspaceNeighborhood(current.bundle, entry, uid, input.offset, input.limit)
  if (Either.isLeft(neighborhood)) return yield* Effect.fail(refuse(neighborhood.left.message))
  return yield* boundedReply({ ...base, neighborhood: neighborhood.right,
    interpretation: "One bundle and one neighborhood read. Unvisited anchors remain unresolved; this is not a complete activated execution context.",
  })
})
