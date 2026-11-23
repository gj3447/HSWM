import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { Effect, Either } from "effect"
import { expect, it } from "vitest"
import { runWorkspaceCli, WORKSPACE_MANIFEST_PATH } from "../../src/hswm/effect-runtime/src/workspace-cli.js"
import { NodePosixServicesLive } from "../../src/hswm/effect-runtime/src/effect-posix-services.js"
import { kgSha256, type KgBundle } from "../../src/hswm/effect-runtime/src/native-kg-bundle-domain.js"
import { decodeWorkspaceManifest } from "../../src/hswm/effect-runtime/src/workspace-manifest-domain.js"
import { runWorkspaceRoute } from "../../src/hswm/effect-runtime/src/workspace-route-runtime.js"

const uid = (value: string) => "sym:AbstractNode:" + value
const json = (value: unknown) => Buffer.from(JSON.stringify(value))
const artifact = "물리 저장소에 남은 원문\n"
const make = (id: string, anchors: readonly string[]): KgBundle => ({
  schema_version: "workspace-route-fixture/v1", bundle_uid: uid(id), status: "TEST", nonclaim: "TEST_ONLY",
  artifact_bindings: [{ path: "docs/" + id + ".md", sha256: kgSha256(artifact) }],
  expected_counts: { nodes: 1, anchors: anchors.length, relations: anchors.length },
  nodes: [{ uid: uid(id), labels: ["AbstractNode"], properties: {
    name: id, authority_class: id === "leaf" ? "USER_PRIMARY" : "SECONDARY_AI", status: "ACTIVE",
    source_path: "docs/" + id + ".md", source_sha256: kgSha256(artifact)
  } }],
  anchors: anchors.map(anchor => ({ uid: uid(anchor), name: anchor, required_labels: ["AbstractNode"] })),
  relations: anchors.map(anchor => ({ from_uid: uid(id), to_uid: uid(anchor), type: "RELATED_TO",
    authority_class: "SECONDARY_AI", scope: "TEST", status: anchor === "untouched" ? "RETIRED" : "PROPOSED" }))
})
const graphPath = (entry: string) => "ontology/" + entry + ".json"
const bundles = new Map([["root", make("root", ["middle"])], ["middle", make("middle", ["leaf", "untouched"])],
  ["leaf", make("leaf", [])], ["untouched", make("untouched", [])]])
const manifestRaw = {
  schema_version: "hswm-workspace-manifest/v1", authority: "SECONDARY_AI_NAVIGATION_ONLY", workflows: [],
  entries: [...bundles].map(([id, bundle]) => ({
    id, title: id, lane: "ENGINEERING", reading: "test fixture", bundle: graphPath(id), document: "docs/" + id + ".md",
    queries: [], shapes: [], anchor_routes: bundle.anchors.map(anchor => ({
      uid: anchor.uid, entry: anchor.name, sha256: kgSha256(json(bundles.get(anchor.name)))
    }))
  }))
}
const pinnedStart = kgSha256(json(bundles.get("root")))
const baseArgs = ["walk", "root", "--sha256", pinnedStart, "--hop", uid("middle"), "--hop", uid("leaf"), "--uid", uid("leaf")]
const graphBytes = new Map([...bundles].map(([key, bundle]) => [graphPath(key), json(bundle)]))
graphBytes.set("docs/leaf.md", Buffer.from(artifact))
const scope = decodeWorkspaceManifest(manifestRaw)
if (Either.isLeft(scope)) throw scope.left

type WalkResult = {
  next: { entry: string; uid?: string; sha256: string }
  traversed: Array<{ hop: { from: string; to: string }; neighborhood: { neighbors: Array<{ edge: { status: string } }> } }>
  remainingHops: string[]
  complete: boolean
  source: { text: string; source: { authority: string; sha256: string } } | null
  reads: { physicalReads: Array<{ path: string; bytes: number }>; bytes: number; reusedReads: number }
}
const result = (stdout: string) => JSON.parse(stdout) as WalkResult
const workspace = resolve(import.meta.dirname, "../../src/hswm/effect-runtime/dist/workspace-process.js")
const readPath = (output: WalkResult) => output.reads.physicalReads.map(row => row.path)
const fill = (path: string, entries: readonly string[]) => {
  const write = (name: string, content: Uint8Array) => {
    const file = join(path, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content, { flag: "wx", mode: 0o600 })
  }
  write(WORKSPACE_MANIFEST_PATH, json(manifestRaw))
  for (const entry of entries) write(entry, graphBytes.get(entry)!)
}

it("continues a pinned route in a fresh process on a separate physical workspace", () => {
  const root = mkdtempSync(join(tmpdir(), "hswm-route-files-"))
  try {
    const all = join(root, "complete")
    const first = join(root, "first")
    const resumed = join(root, "resumed")
    const paths = [graphPath("root"), graphPath("middle"), graphPath("leaf"), "docs/leaf.md"]
    fill(all, paths)
    fill(first, paths.slice(0, 2))
    fill(resumed, paths.slice(1))
    expect(statSync(join(first, graphPath("middle"))).ino).not.toBe(statSync(join(resumed, graphPath("middle"))).ino)
    const call = (checkout: string, args: string[]) => spawnSync(process.execPath, [workspace, ...args, "--checkout", checkout],
      { encoding: "utf8", timeout: 5000 })
    const invoke = (checkout: string, args: string[]) => {
      const read = call(checkout, args)
      expect(read.status, read.stderr).toBe(0)
      return result(read.stdout)
    }
    const uninterrupted = invoke(all, baseArgs)
    expect(readPath(uninterrupted)).toEqual(paths)
    expect(uninterrupted.reads.reusedReads).toBe(2)
    expect(uninterrupted.reads.bytes).toBe(paths.reduce((sum, path) => sum + graphBytes.get(path)!.byteLength, 0))
    expect(uninterrupted.source).toMatchObject({ text: artifact, source: { authority: "USER_PRIMARY" } })
    expect(uninterrupted.traversed[0]?.neighborhood.neighbors.map(row => row.edge.status)).toContain("RETIRED")
    const prefix = invoke(first, [...baseArgs, "--hop-limit", "1"])
    expect(prefix.complete).toBe(false)
    expect(prefix.source).toBeNull()
    expect(prefix.remainingHops).toEqual([uid("leaf")])
    expect(readPath(prefix)).toEqual(paths.slice(0, 2))
    const suffixArgs = ["walk", prefix.next.entry, "--sha256", prefix.next.sha256, "--hop", prefix.remainingHops[0]!, "--uid", uid("leaf")]
    const suffix = invoke(resumed, suffixArgs)
    expect(suffix.complete).toBe(true)
    expect(readPath(suffix)).toEqual(paths.slice(1))
    expect(suffix.reads.reusedReads).toBe(1)
    expect([...prefix.traversed, ...suffix.traversed]).toEqual(uninterrupted.traversed)
    expect(suffix.next).toEqual(uninterrupted.next)
    expect(suffix.source).toEqual(uninterrupted.source)
    expect(prefix.reads.bytes + suffix.reads.bytes - uninterrupted.reads.bytes).toBe(graphBytes.get(graphPath("middle"))!.byteLength)

    const tooSmall = call(all, [...baseArgs, "--max-read-bytes", String(uninterrupted.reads.bytes - 1)])
    expect(tooSmall.status).toBe(2)
    expect(tooSmall.stdout).toBe("")
    const drift = join(root, "drift")
    fill(drift, [graphPath("middle")])
    writeFileSync(join(drift, graphPath("middle")), Buffer.concat([graphBytes.get(graphPath("middle"))!, Buffer.from("\n")]))
    const refused = call(drift, suffixArgs)
    expect(refused.status).toBe(2)
    expect(refused.stderr).toMatch(/digest|SHA-256/i)
    expect(refused.stdout).toBe("")
    if (process.env["HSWM_WORKSPACE_ROUTE_EVIDENCE"] === "1") {
      console.log(JSON.stringify({ evidence: "PHYSICAL_WORKSPACE_ROUTE",
        uninterrupted: uninterrupted.reads, prefix: prefix.reads, restarted: suffix.reads,
        targetBundleSha256: uninterrupted.next.sha256, sourceSha256: uninterrupted.source?.source.sha256, sourceAuthority: uninterrupted.source?.source.authority }))
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it("passes the exact remaining file cap to the scoped read port", async () => {
  const reads: Array<[string, number | undefined]> = []
  const one = graphBytes.get(graphPath("root"))!.byteLength
  const middle = graphBytes.get(graphPath("middle"))!.byteLength
  const leaf = graphBytes.get(graphPath("leaf"))!.byteLength
  const last = graphBytes.get("docs/leaf.md")!.byteLength
  const maximum = one + middle + leaf + last - 1
  await expect(Effect.runPromise(runWorkspaceRoute({ entryId: "root", expectedSha256: pinnedStart,
    hops: [uid("middle"), uid("leaf")], finalUid: uid("leaf"), hopLimit: 16,
    manifest: scope.right, limit: 16, maximumBytes: 65536, maximumReadBytes: maximum,
    read: (path, cap) => Effect.suspend(() => {
      reads.push([path, cap])
      const value = graphBytes.get(path)
      return value && cap !== undefined && value.byteLength <= cap
        ? Effect.succeed(value) : Effect.fail(new Error("refused before reading file body"))
    }) }))).rejects.toThrow("refused before reading file body")
  expect(reads).toEqual([[graphPath("root"), maximum], [graphPath("middle"), maximum - one],
    [graphPath("leaf"), maximum - one - middle], ["docs/leaf.md", last - 1]])
})

it("keeps the prior CLI validations isolated from the new traversal flags", async () => {
  const cli = (args: string[]) => runWorkspaceCli(args).pipe(Effect.provide(NodePosixServicesLive))
  expect(Either.isLeft(await Effect.runPromise(Effect.either(cli(["follow", "root", "--uid", uid("middle"), "--hop-limit", "1"]))))).toBe(true)
  expect(Either.isLeft(await Effect.runPromise(Effect.either(cli(["walk", "root", "--hop", uid("middle")]))))).toBe(true)
})
