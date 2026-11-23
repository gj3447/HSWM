/** A caller-authorized HTTP read port for pinned workspace files. */
import { Effect, Schema } from "effect"
import { refuse } from "./effect-process-main.js"
import { readBoundedHttpBody } from "./evidence-acquisition-http.js"
import { kgSha256 } from "./native-kg-bundle-domain.js"
import { workspaceRouteMaximumReadBytes } from "./workspace-route-runtime.js"

const Pin = Schema.String.pipe(Schema.pattern(/^[a-f0-9]{64}$/))
const BindingSchema = Schema.Struct({
  path: Schema.NonEmptyString,
  url: Schema.NonEmptyString,
  sha256: Pin,
  byteLength: Schema.Number.pipe(Schema.int(), Schema.between(1, workspaceRouteMaximumReadBytes))
})
const PeerFiles = Schema.Array(BindingSchema).pipe(Schema.minItems(1))
export type WorkspacePeerFile = typeof BindingSchema.Type

const repositoryPath = (path: string) =>
  /^(ontology|schemas|docs|_research|src|tests|\.vscode)\//.test(path) &&
  !path.includes("\\") && !path.includes("\0") && path.split("/").every(part => part !== "" && part !== "." && part !== "..")

const exactHttpLocator = (literal: string) => {
  try {
    const uri = new URL(literal)
    const transport = uri.protocol === "https:" || (uri.protocol === "http:" && uri.hostname === "127.0.0.1")
    return transport && uri.href === literal && !uri.username && !uri.password && !uri.search && !uri.hash
  } catch { return false }
}

/** Use the supplied owner check for every bound file. Initialization validates
 * configuration and never grants access or contacts a service.
 */
export const prepareWorkspacePeerRead = <E, R, B = never, S = never>(raw: unknown, ports: {
  readonly fetch: typeof globalThis.fetch
  readonly authorize: (file: WorkspacePeerFile) => Effect.Effect<void, E, R>
  readonly reserve?: (file: WorkspacePeerFile) => Effect.Effect<void, B, S>
  readonly timeoutMs: number
}) => Effect.gen(function* () {
  const { fetch, authorize, reserve, timeoutMs } = ports
  const files = yield* Schema.decodeUnknownEither(PeerFiles)(raw, { onExcessProperty: "error" }).pipe(
    Effect.mapError(() => refuse("Invalid workspace peer file bindings")))
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 ||
      new Set(files.map(file => file.path)).size !== files.length ||
      files.some(file => !repositoryPath(file.path) || !exactHttpLocator(file.url))) {
    return yield* Effect.fail(refuse("Invalid workspace peer paths, locators or timeout"))
  }
  const bindings = new Map(files.map(file => [file.path, Object.freeze({ ...file })]))
  const locate = (path: string) => Effect.suspend(() => {
    const file = bindings.get(path)
    return file ? Effect.succeed(file) : Effect.fail(refuse("Workspace file has no selected peer binding"))
  })
  const revalidateRead = (path: string) => locate(path).pipe(Effect.flatMap(authorize))
  const read = (path: string, maximumBytes = workspaceRouteMaximumReadBytes) => Effect.gen(function* () {
    const file = yield* locate(path)
    if (!Number.isSafeInteger(maximumBytes) || maximumBytes < file.byteLength ||
        maximumBytes > workspaceRouteMaximumReadBytes) return yield* Effect.fail(refuse("Pinned peer file exceeds the remaining read budget"))
    yield* authorize(file)
    if (reserve) {
      yield* reserve(file)
      yield* authorize(file)
    }
    const data = yield* Effect.acquireUseRelease(Effect.sync(() => new AbortController()), controller => Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: () => fetch(file.url, { method: "GET", redirect: "error", credentials: "omit",
          signal: controller.signal, headers: { accept: "application/octet-stream", "accept-encoding": "identity" } }),
        catch: () => refuse("Workspace peer GET failed; no automatic retry")
      })
      if (response.redirected || (response.url !== "" && response.url !== file.url) ||
          response.status !== 200 || response.body === null) {
        return yield* Effect.fail(refuse("Workspace peer did not return the selected complete file"))
      }
      const length = response.headers.get("content-length")
      if (length !== null && (!/^\d+$/.test(length) || Number(length) !== file.byteLength)) {
        return yield* Effect.fail(refuse("Workspace peer declared a different file length"))
      }
      return yield* readBoundedHttpBody(response.body, file.byteLength).pipe(
        Effect.mapError(error => refuse(error.detail)))
    }).pipe(Effect.timeoutFail({ duration: timeoutMs, onTimeout: () => refuse("Workspace peer read timed out") })),
    controller => Effect.sync(() => controller.abort()))
    if (data.byteLength !== file.byteLength || kgSha256(data) !== file.sha256) {
      return yield* Effect.fail(refuse("Workspace peer file differs from its pinned bytes"))
    }
    yield* authorize(file)
    return data
  })
  return { read, revalidateRead }
})
