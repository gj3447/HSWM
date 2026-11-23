/** Compare the observed local costs of native and Schur assembly on identical inputs. */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { lstat, readFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { Effect } from "effect"
import type { CanonicalAtomV2DurableRuntime } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-durable-runtime.js"
import type { CanonicalAtomV2Key } from "../../src/hswm/effect-runtime/src/canonical-atom-v2-schema.js"
import { assembleContextActivation } from "../../src/hswm/effect-runtime/src/semantic-context-activation-runtime.js"
import { contextHash, contextJson, type ContextSpec } from "../../src/hswm/effect-runtime/src/semantic-context-domain.js"
import { expandPooledContext, type PooledSemanticContext } from "../../src/hswm/effect-runtime/src/semantic-context-pool-domain.js"
import { renderContextPrompt } from "../../src/hswm/effect-runtime/src/semantic-context-presentation-domain.js"
import { prepareSemanticContext } from "../../src/hswm/effect-runtime/src/semantic-context-runtime.js"
import { assembleSchurActivation } from "./schur-activation-map.mjs"

const revision = "71b8b174857e25106d39b61a9e6f30d927da8b01"
const directory = "test/fixtures/es-modules"
const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")
const require = (ok: boolean, message: string) => { if (!ok) throw new Error(message) }
type Renderer = "CJS" | "ESM"
type Source = Readonly<{ name: string; renderer: Renderer; sourceSha256: string; source: string; localPath: string }>

export async function readSchurNodeCorpus(reportPath: string, sourceDirectory: string) {
  const report = await readFile(reportPath)
  const { manifest, node } = JSON.parse(report.toString("utf8")) as {
    node: string
    manifest: { source: string; revision: string; directory: string; files: ReadonlyArray<{
      name: string; path: string; size: number; gitBlobSha1: string; sourceSha256: string; renderer: Renderer
    }> }
  }
  require(manifest.source === "nodejs/node" && manifest.revision === revision && manifest.directory === directory &&
    manifest.files.length === 81 && new Set(manifest.files.map(file => file.name)).size === 81 && node === process.version,
  "Corpus manifest or Node version differs from the sealed cohort")
  const sources: Source[] = []
  for (const row of manifest.files) {
    const { name, sourceSha256, renderer } = row
    require(basename(name) === name && !name.includes("\\") && row.path === directory + "/" + name &&
      ((renderer === "CJS" && name.endsWith(".cjs")) || (renderer === "ESM" && name.endsWith(".mjs"))) &&
      Number.isSafeInteger(row.size) && row.size >= 0 && row.size <= 65536, "Invalid pinned fixture path or size")
    const localPath = join(sourceDirectory, name)
    const stat = await lstat(localPath)
    require(stat.isFile() && stat.size === row.size, "Expected the exact regular source file")
    const raw = await readFile(localPath)
    const blob = createHash("sha1").update("blob " + raw.byteLength + "\0").update(raw).digest("hex")
    require(raw.byteLength === row.size && digest(raw) === sourceSha256 && blob === row.gitBlobSha1,
      "Node source does not match its archived byte and Git pins")
    sources.push({ name, renderer, sourceSha256, localPath, source: new TextDecoder("utf-8", { fatal: true }).decode(raw) })
  }
  return { sourceRevision: revision, archivedReportSha256: digest(report), sources }
}

export const schurBenchmarkConfig = {
  encoderRevision: "node-syntax-cost/v1", featureNames: ["bias", "commonjs", "esm-keyword", "long-source"], alpha: 0.6
} as const

export const schurBenchmarkFeatures = (renderer: Renderer, source: string, event: string) => ({
  encoderRevision: schurBenchmarkConfig.encoderRevision, eventSha256: contextHash(event),
  values: [1, Number(renderer === "CJS"), Number(/\b(?:import|export)\s/.test(source)), Number(Buffer.byteLength(source) >= 128)]
})

export function observeNodeSyntax(path: string) {
  const result = spawnSync(process.execPath, ["--check", path], { encoding: "utf8", env: {}, timeout: 5000, maxBuffer: 262144 })
  if (result.error || result.signal !== null || (result.status !== 0 && result.status !== 1)) {
    throw new Error("Node syntax observation did not return a bounded exit status")
  }
  return result.status
}

const timed = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.suspend(() => {
  const started = process.hrtime.bigint()
  return effect.pipe(Effect.map(value => ({ value, ns: Number(process.hrtime.bigint() - started) })))
})

const summaries = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!
  return { medianNs: at(0.5), p95Ns: at(0.95), count: sorted.length }
}

export const compareSchurNodeCost = (runtime: CanonicalAtomV2DurableRuntime["Type"], baseSpec: ContextSpec,
  policyKey: CanonicalAtomV2Key, corpus: Awaited<ReturnType<typeof readSchurNodeCorpus>>, countTokens: (prompt: string) => number) =>
  Effect.gen(function* () {
    const state = (yield* runtime.snapshot).canonical.revision
    const planFor = (source: Source) => prepareSemanticContext(runtime, { ...baseSpec, event: JSON.stringify({
      fixturePath: source.name, moduleMode: source.renderer, sourceSha256: source.sourceSha256, source: source.source
    }) })
    const decisionFor = (record: Source, event: string) => ({
      policyKey, mode: "EXPLOIT", features: schurBenchmarkFeatures(record.renderer, record.source, event)
    })
    for (const source of corpus.sources.slice(0, 4)) {
      const plan = yield* planFor(source)
      const decision = decisionFor(source, plan.spec.event)
      yield* assembleContextActivation(runtime, plan, decision)
      yield* assembleSchurActivation(runtime, plan, decision)
    }
    const rows = yield* Effect.forEach(corpus.sources, (source, index) => Effect.gen(function* () {
      const plan = yield* planFor(source)
      const decision = decisionFor(source, plan.spec.event)
      const native = timed(assembleContextActivation(runtime, plan, decision))
      const schur = timed(assembleSchurActivation(runtime, plan, decision))
      // Alternate the first arm before any timing or observation is inspected.
      const fullFirst = index % 2 === 0
      const [reference, mapped] = yield* (fullFirst ? Effect.zip(native, schur) : Effect.zip(schur, native).pipe(
        Effect.map(([mapped, reference]) => [reference, mapped] as const)))
      const fullAssembly = reference.value.assembly, mappedAssembly = mapped.value.assembly
      if (!fullAssembly || !mappedAssembly || fullAssembly.assemblySha256 !== mappedAssembly.assemblySha256 ||
          reference.value.selection.policyContent.sha256 !== mapped.value.sourceContent.sha256) {
        return yield* Effect.fail(new Error("Mapped assembly lost the exact native policy or context"))
      }
      const fullPrompt = yield* renderContextPrompt(fullAssembly, "execution_tail")
      const mappedPrompt = yield* renderContextPrompt(mappedAssembly, "execution_tail")
      require(fullPrompt === mappedPrompt, "Mapped choice changes the outgoing model prompt")
      const fullTokens = countTokens(fullPrompt), mappedTokens = countTokens(mappedPrompt)
      require(Number.isSafeInteger(fullTokens) && fullTokens > 0 && fullTokens === mappedTokens,
        "Pinned local tokenization differs for identical prompts")
      const pooledPrompt = yield* renderContextPrompt(fullAssembly, "pooled_context_v1")
      const pooled = JSON.parse(pooledPrompt.split("\n")[1]!) as PooledSemanticContext
      const recovered = yield* expandPooledContext(pooled, contextHash(fullAssembly.payload))
      require(contextJson(recovered) === contextJson(fullAssembly.payload), "Pool lost bytes of the bound context")
      const pooledTokens = countTokens(pooledPrompt)
      require(Number.isSafeInteger(pooledTokens) && pooledTokens > 0, "Invalid token count for pooled prompt")
      const observe = timed(Effect.tryPromise({ try: async () => {
        require(digest(await readFile(source.localPath)) === source.sourceSha256, "Source changed before Node measurement")
        return observeNodeSyntax(source.localPath)
      }, catch: error => error }))
      const firstNode = yield* observe
      const secondNode = yield* observe
      require(firstNode.value === secondNode.value, "Node exit differs between the two costs under comparison")
      return {
        name: source.name, sourceSha256: source.sourceSha256, fullFirst, sourcePolicySha256: mapped.value.sourceContent.sha256,
        selection: reference.value.selection.candidateId, retained: mapped.value.view.retained,
        view: mapped.value.view.status, exit: firstNode.value, contextSha256: fullAssembly.assemblySha256,
        fullPolicyBytes: reference.value.selection.policyContent.byteLength,
        projectedPolicyBytes: Buffer.byteLength(contextJson(mapped.value.view.policy)),
        promptBytes: Buffer.byteLength(fullPrompt), promptTokens: fullTokens,
        pooledPromptBytes: Buffer.byteLength(pooledPrompt), pooledPromptTokens: pooledTokens,
        fullAssemblyNs: reference.ns, schurAssemblyNs: mapped.ns,
        fullNodeNs: (fullFirst ? firstNode : secondNode).ns, schurNodeNs: (fullFirst ? secondNode : firstNode).ns
      }
    }))
    require((yield* runtime.snapshot).canonical.revision === state, "AUDIT changed the native graph")
    const tally = (key: "promptBytes" | "promptTokens" | "pooledPromptBytes" | "pooledPromptTokens" | "fullPolicyBytes" | "projectedPolicyBytes") =>
      rows.reduce((sum, row) => sum + row[key], 0)
    return {
      contract: "hswm-schur-native-cost/v1", node: process.version, sourceRevision: corpus.sourceRevision,
      archivedReportSha256: corpus.archivedReportSha256, policyKey, stateRevision: state, modelCalls: 0,
      warmupCases: 4, nodeCalls: rows.length * 2, fullFirst: rows.filter(row => row.fullFirst).length,
      mapped: rows.filter(row => row.view === "MAPPED").length,
      byteCounts: { fullPolicy: tally("fullPolicyBytes"), projectedPolicy: tally("projectedPolicyBytes"),
        promptPerArm: tally("promptBytes"), tokensPerArm: tally("promptTokens"),
        pooledPrompt: tally("pooledPromptBytes"), pooledTokens: tally("pooledPromptTokens") },
      latency: {
        nativeAssembly: summaries(rows.map(row => row.fullAssemblyNs)), schurAssembly: summaries(rows.map(row => row.schurAssemblyNs)),
        pairedAssemblyDelta: summaries(rows.map(row => row.schurAssemblyNs - row.fullAssemblyNs)),
        nativeNode: summaries(rows.map(row => row.fullNodeNs)), schurNode: summaries(rows.map(row => row.schurNodeNs))
      }, rows
    }
  })
