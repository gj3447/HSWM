import { execFile, spawn } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { createInterface } from "node:readline"
import { promisify } from "node:util"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { refuse } from "../../src/hswm/effect-runtime/src/effect-process-main.js"
import { kgSha256, type KgBundle } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { decodeWorkspaceManifest } from "../../src/hswm/effect-runtime/src/workspace-manifest-domain.js"
import { prepareWorkspacePeerRead } from "../../src/hswm/effect-runtime/src/workspace-peer-read.js"
import { runWorkspaceRoute } from "../../src/hswm/effect-runtime/src/workspace-route-runtime.js"
import { createWorkspacePeerBudget, openWorkspacePeerBudget, workspacePeerFilePin } from "../../src/hswm/effect-runtime/src/workspace-peer-budget.js"
import { NodePosixFileSystemLive } from "../../src/hswm/effect-runtime/src/effect-posix-filesystem.js"

const uid = (value: string) => "sym:AbstractNode:" + value
const json = (value: unknown) => Buffer.from(JSON.stringify(value))
const sourceBytes = Buffer.from("Peer A에서 Peer B의 고정 원문을 읽는다.\n")
const bundlePath = (id: string) => "ontology/" + id + ".json"
const sourcePath = "docs/leaf.md"
const make = (id: string, children: string[]): KgBundle => ({
  schema_version: "workspace-peer-fixture/v1", bundle_uid: uid(id), status: "TEST", nonclaim: "TEST_ONLY",
  artifact_bindings: [{ path: sourcePath, sha256: kgSha256(sourceBytes) }],
  expected_counts: { nodes: 1, anchors: children.length, relations: children.length },
  nodes: [{ uid: uid(id), labels: ["AbstractNode"], properties: { name: id, status: "ACTIVE",
    authority_class: id === "leaf" ? "USER_PRIMARY" : "SECONDARY_AI",
    ...(id === "leaf" ? { source_path: sourcePath, source_sha256: kgSha256(sourceBytes) } : {})
  } }],
  anchors: children.map(name => ({ uid: uid(name), name, required_labels: ["AbstractNode"] })),
  relations: children.map(name => ({ from_uid: uid(id), to_uid: uid(name), type: "RELATED_TO",
    authority_class: "SECONDARY_AI", scope: "TEST", status: name === "untouched" ? "RETIRED" : "PROPOSED" }))
})
const graphs = new Map([["root", make("root", ["middle"])], ["middle", make("middle", ["leaf", "untouched"])],
  ["leaf", make("leaf", [])], ["untouched", make("untouched", [])]])
const data = new Map([...graphs].map(([id, value]) => [bundlePath(id), json(value)]))
data.set(sourcePath, sourceBytes)
const manifestRaw = {
  schema_version: "hswm-workspace-manifest/v1", authority: "SECONDARY_AI_NAVIGATION_ONLY", workflows: [],
  entries: [...graphs].map(([id, graph]) => ({
    id, title: id, lane: "ENGINEERING", reading: "fixture", bundle: bundlePath(id), document: "docs/" + id + ".md",
    queries: [], shapes: [], anchor_routes: graph.anchors.map(anchor => ({ uid: anchor.uid, entry: anchor.name,
      sha256: kgSha256(data.get(bundlePath(anchor.name))!) }))
  }))
}
const checked = decodeWorkspaceManifest(manifestRaw)
if (Either.isLeft(checked)) throw checked.left
const manifest = checked.right
const initial = {
  entryId: "root", expectedSha256: kgSha256(data.get(bundlePath("root"))!), hops: [uid("middle"), uid("leaf")],
  finalUid: uid("leaf"), hopLimit: 16, limit: 16, maximumBytes: 65536, maximumReadBytes: 65536, manifest
}
const paths = [bundlePath("root"), bundlePath("middle"), bundlePath("leaf"), sourcePath]
const fixtureServer = `
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const entries = new Map(JSON.parse(process.argv[1]));
const server = createServer((request, response) => {
  const path = entries.get(request.url);
  if (request.method !== "GET" || path === undefined || request.headers.authorization || request.headers.cookie) {
    response.writeHead(403).end();
    return;
  }
  const data = readFileSync(path);
  process.stdout.write(JSON.stringify({ read: request.url, bytes: data.length }) + "\\n");
  response.writeHead(200, { "content-type": "application/octet-stream", "content-length": data.length }).end(data);
});
server.listen(0, "127.0.0.1", () => process.stdout.write(JSON.stringify({ port: server.address().port }) + "\\n"));
`

const startPeer = async (root: string, files: string[]) => {
  const locations = files.map(file => {
    const path = join(root, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, data.get(file)!, { flag: "wx", mode: 0o600 })
    return ["/" + file, path]
  })
  const child = spawn(process.execPath, ["--input-type=module", "-e", fixtureServer, JSON.stringify(locations)],
    { env: {}, stdio: ["ignore", "pipe", "pipe"] })
  const exited = once(child, "exit")
  const reader = createInterface({ input: child.stdout })
  const lines: Array<{ read: string; bytes: number }> = []
  try {
    const first = await Promise.race([
      once(reader, "line", { signal: AbortSignal.timeout(5000) }),
      exited.then(() => { throw new Error("Fixture peer exited before listening") })
    ])
    const { port } = JSON.parse(String(first[0])) as { port: number }
    reader.on("line", line => { lines.push(JSON.parse(line) as { read: string; bytes: number }) })
    return { pid: child.pid!, lines, files: files.map(path => ({
      path, url: "http://127.0.0.1:" + port + "/" + path, sha256: kgSha256(data.get(path)!), byteLength: data.get(path)!.byteLength
    })), close: async () => { child.kill(); await exited } }
  } catch (error) {
    child.kill()
    await exited
    throw error
  }
}
const subprocess = promisify(execFile)
const dist = resolve(import.meta.dirname, "../../src/hswm/effect-runtime/dist")
const dependencies = resolve(import.meta.dirname, "../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js")
const client = `
import { Effect } from ${JSON.stringify(dependencies)};
import { prepareWorkspacePeerRead } from ${JSON.stringify(join(dist, "workspace-peer-read.js"))};
import { decodeWorkspaceManifest } from ${JSON.stringify(join(dist, "workspace-manifest-domain.js"))};
import { runWorkspaceRoute } from ${JSON.stringify(join(dist, "workspace-route-runtime.js"))};
import { openWorkspacePeerBudget } from ${JSON.stringify(join(dist, "workspace-peer-budget.js"))};
import { NodePosixFileSystemLive } from ${JSON.stringify(join(dist, "effect-posix-filesystem.js"))};
const { files, route, revokePath, ledger } = JSON.parse(process.argv[1]);
const manifest = decodeWorkspaceManifest(route.manifest);
if (manifest._tag === "Left") throw manifest.left;
const permitted = new Map(files.map(file => [file.path,file.sha256]));
let scopedReads = 0;
const result = await Effect.runPromise(Effect.gen(function*(){
  const budget = ledger ? yield* openWorkspacePeerBudget(ledger.directory, ledger.plan) : null;
  const port = yield* prepareWorkspacePeerRead(files, { fetch, timeoutMs:3000,
    ...(budget ? { reserve: budget.reserve } : {}),
    authorize: file => Effect.suspend(() => {
      if (file.path === revokePath && ++scopedReads > 2) permitted.delete(file.path);
      return permitted.get(file.path) === file.sha256 ? Effect.void : Effect.fail("Fixture lease refused");
    })
  });
  return yield* runWorkspaceRoute({ ...route, manifest: manifest.right, ...port });
}).pipe(Effect.provide(NodePosixFileSystemLive)));
process.stdout.write(result.stdout);
`
const walkResult = (raw: string) => JSON.parse(raw) as {
  traversed: unknown[]; complete: boolean; next: { entry: string; uid: string; sha256: string }; remainingHops: string[];
  source: { source: { authority: string }; text: string } | null; reads: { bytes: number; reusedReads: number; physicalReads: unknown[] }
}

it("traverses selected peer files across real processes and reopens the pinned cursor without unrelated reads", async () => {
  const root = mkdtempSync(join(tmpdir(), "workspace-peers-"))
  const peers: Array<Awaited<ReturnType<typeof startPeer>>> = []
  try {
    const one = await startPeer(join(root, "peer-one"), paths.slice(0, 1))
    peers.push(one)
    const two = await startPeer(join(root, "peer-two"), paths.slice(1))
    peers.push(two)
    const files = [...one.files, ...two.files]
    const invoke = async (bindings: typeof files, route: typeof initial, revokePath?: string,
      ledger?: { directory: string; plan: unknown }) => {
      const payload = JSON.stringify({ files: bindings, route, revokePath, ledger })
      const proc = subprocess(process.execPath, ["--input-type=module", "-e", client, payload], { timeout: 15000, env: {} })
      return { pid: proc.child.pid, result: walkResult((await proc).stdout) }
    }
    const uninterrupted = await invoke(files, initial)
    expect(uninterrupted.result.complete).toBe(true)
    expect(uninterrupted.result.reads.physicalReads).toHaveLength(4)
    expect(uninterrupted.result.reads.reusedReads).toBe(2)
    expect(uninterrupted.result.source).toMatchObject({ source: { authority: "USER_PRIMARY" }, text: sourceBytes.toString("utf8") })
    const budget = uninterrupted.result.reads.bytes + data.get(bundlePath("middle"))!.byteLength
    const ledger = { directory: join(root, "budget"), plan: {
      contract: "hswm-workspace-peer-budget/v1", scopeSha256: kgSha256(json(initial)),
      maximumRequests: 5, maximumReadBytes: budget,
      files: files.map(file => ({ fileSha256: workspacePeerFilePin(file), byteLength: file.byteLength }))
    } }
    const local = <A, E>(effect: Effect.Effect<A, E, import("../../src/hswm/effect-runtime/src/effect-posix-filesystem.js").PosixFileSystem>) =>
      Effect.runPromise(effect.pipe(Effect.provide(NodePosixFileSystemLive)))
    await local(createWorkspacePeerBudget(ledger.directory, ledger.plan))
    const first = await invoke(files.slice(0, 2), { ...initial, hopLimit: 1, maximumReadBytes: budget }, undefined, ledger)
    expect(first.result.complete).toBe(false)
    expect(first.result.source).toBeNull()
    const persisted = await local(openWorkspacePeerBudget(ledger.directory, ledger.plan))
    expect(await Effect.runPromise(persisted.inspect())).toMatchObject({
      requests: 2, bytes: first.result.reads.bytes, remainingBytes: budget - first.result.reads.bytes
    })
    // The resumed caller deliberately repeats the original local cap.
    const second = await invoke(two.files, { ...initial, entryId: first.result.next.entry,
      expectedSha256: first.result.next.sha256, hops: first.result.remainingHops, maximumReadBytes: budget }, undefined, ledger)
    const exhausted = await Effect.runPromise(persisted.inspect())
    expect(exhausted).toMatchObject({ requests: 5, bytes: budget, remainingRequests: 0, remainingBytes: 0 })
    await expect(invoke(two.files, { ...initial, entryId: second.result.next.entry, expectedSha256: second.result.next.sha256,
      hops: [], maximumReadBytes: budget }, undefined, ledger)).rejects.toThrow("Stored workspace peer read budget is exhausted")
    expect(new Set([uninterrupted.pid, first.pid, second.pid, one.pid, two.pid]).size).toBe(5)
    expect(second.result.complete).toBe(true)
    expect(second.result.source).toEqual(uninterrupted.result.source)
    expect([...first.result.traversed, ...second.result.traversed]).toEqual(uninterrupted.result.traversed)
    expect(first.result.reads.bytes + second.result.reads.bytes).toBe(budget)
    await expect(invoke(files, initial, bundlePath("middle"))).rejects.toThrow("Fixture lease refused")
    expect(one.lines.map(row => row.read)).toEqual(["/" + paths[0], "/" + paths[0], "/" + paths[0]])
    expect(two.lines.map(row => row.read)).toEqual([...paths.slice(1), paths[1], ...paths.slice(1), paths[1]].map(path => "/" + path))
    if (process.env["HSWM_WORKSPACE_PEER_EVIDENCE"] === "1") {
      console.log(JSON.stringify({ evidence: "WORKSPACE_PEER_READBACK", peers: 2, clients: 5, successfulClients: 3, getCount: one.lines.length + two.lines.length,
        uninterrupted: uninterrupted.result.reads, prefix: first.result.reads, restarted: second.result.reads,
        resumedReadBudget: budget, storedBudget: exhausted, exhaustedClientReads: 0, revokedClientReads: 2 }))
    }
  } finally {
    await Promise.all(peers.map(peer => peer.close()))
    rmSync(root, { recursive: true, force: true })
  }
}, 30000)

const bindings = paths.map(path => ({ path, url: "https://scoped-peer.example/" + path,
  sha256: kgSha256(data.get(path)!), byteLength: data.get(path)!.byteLength }))
const prepare = (requests: string[], limit?: { path: string; after: number }) => Effect.gen(function* () {
  const asked = new Map<string, number>()
  return yield* prepareWorkspacePeerRead(bindings, {
    timeoutMs: 3000,
    authorize: binding => Effect.suspend(() => {
      const count = (asked.get(binding.path) ?? 0) + 1
      asked.set(binding.path, count)
      return limit?.path === binding.path && count > limit.after ? Effect.fail(refuse("Peer read revoked")) : Effect.void
    }),
    fetch: async url => {
      const selected = bindings.find(binding => binding.url === String(url))!
      requests.push(selected.path)
      return new Response(new Uint8Array(data.get(selected.path)!))
    }
  })
})

it("refuses revoked cache reuse before the next peer read and rechecks all reads before publishing", async () => {
  for (const [deniedPath, after, expected] of [
    [paths[0]!, 0, []], [paths[0]!, 1, paths.slice(0, 1)], [paths[1]!, 2, paths.slice(0, 2)], [paths[0]!, 2, paths]
  ] as const) {
    const requests: string[] = []
    const trial = Effect.gen(function* () {
      const port = yield* prepare(requests, { path: deniedPath, after })
      return yield* runWorkspaceRoute({ ...initial, ...port })
    })
    const result = await Effect.runPromise(Effect.either(trial))
    expect(result).toMatchObject({ _tag: "Left", left: { detail: "Peer read revoked" } })
    expect(requests).toEqual(expected)
  }
})

it("uses a pinned file size to refuse insufficient budget before network transport", async () => {
  const requests: string[] = []
  const trial = Effect.gen(function* () {
    const port = yield* prepare(requests)
    return yield* runWorkspaceRoute({ ...initial, ...port,
      maximumReadBytes: paths.reduce((sum, path) => sum + data.get(path)!.byteLength, 0) - 1 })
  })
  expect(await Effect.runPromise(Effect.either(trial))).toMatchObject({ _tag: "Left", left: {
    detail: "Pinned peer file exceeds the remaining read budget"
  } })
  expect(requests).toEqual(paths.slice(0, 3))
})

it("refuses mismatched bytes, unknown files and redirects without retrying", async () => {
  let calls = 0
  const trial = (redirect: boolean) => Effect.gen(function* () {
    const port = yield* prepareWorkspacePeerRead(bindings.slice(0, 1), {
      timeoutMs: 3000, authorize: () => Effect.void,
      fetch: async (_input, options) => {
        calls++
        expect(options?.redirect).toBe("error")
        expect(options?.credentials).toBe("omit")
        return redirect ? new Response(null, { status: 302, headers: { location: "https://outside.example/" } }) :
          new Response(new Uint8Array(bindings[0]!.byteLength))
      }
    })
    return yield* port.read(paths[0]!)
  })
  expect(await Effect.runPromise(Effect.either(trial(false)))).toMatchObject({ _tag: "Left", left: { detail: "Workspace peer file differs from its pinned bytes" } })
  expect(await Effect.runPromise(Effect.either(trial(true)))).toMatchObject({ _tag: "Left", left: { detail: "Workspace peer did not return the selected complete file" } })
  const expectNoRead = Effect.gen(function* () {
    const port = yield* prepareWorkspacePeerRead(bindings.slice(0, 1),
      { timeoutMs: 3000, authorize: () => Effect.void, fetch: async () => { throw new Error("Unexpected transport") } })
    return yield* port.read(paths[1]!)
  })
  expect(await Effect.runPromise(Effect.either(expectNoRead))).toMatchObject({ _tag: "Left", left: { detail: "Workspace file has no selected peer binding" } })
  expect(calls).toBe(2)
})
